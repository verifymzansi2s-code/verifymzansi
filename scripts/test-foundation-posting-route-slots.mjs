#!/usr/bin/env node
// Behaviour checks for 20261231190000_posting_route_slots.sql: an account with a
// running approval on an open posting route buys and renews slots within its own
// limit (1 for a shop, 5 for a company) and never beyond the end of its
// approval; members with an accepted ID review, and accounts without anything,
// get exactly what they got before.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate, with the synthetic world of the staff payment checks and the reviewed
// internal.current_verified_identity. Both routes are off and stay off in every
// real database; they are opened here only, by replacing a table check in the
// throwaway database.
//
//   node --import tsx scripts/test-foundation-posting-route-slots.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all. Nothing
// contacts Ozow or sends email.
import { randomUUID } from "node:crypto";
import assert from "node:assert/strict";
import { sqlLiteral } from "./lib/foundation-sql-checks.mjs";
import { REVIEWED_IDENTITY_SQL, applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  P180,
  P30,
  checkBodiesPreflightAndApply,
  fingerprintOf,
  functionBodyMd5,
  ozowNoticeSql,
  ozowOpen,
  psqlSessions,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261231190000_posting_route_slots.sql";
const LABEL = "posting route slots";
const BODIES = {
  "internal.individual_slot_limit(text)": [
    "90ecd5c02572cc9831468458f3ae0e2d",
    "5aeed8d49288da50d83bfa6c01a0f529",
  ],
  "internal.start_slot_checkout(uuid,integer,bigint,boolean)": [
    "c8035d1400d4786ded224cbfda9b0864",
    "3fd86d1a7435aed572c3b6a4d494264b",
  ],
  "internal.start_slot_renewal_checkout(uuid[],uuid,bigint,boolean)": [
    "4c9ceef45be61e47ec685d82e8392c96",
    "843d542d02b6429e8d4b05e6f677a5fb",
  ],
  "internal.claim_checkout_request(uuid,uuid)": [
    "d4888cb474ab79f2743c63d5adb52912",
    "27aa02919fc8c31d5987471ed40d029a",
  ],
  "internal.complete_checkout_request(uuid,uuid,uuid,text,text)": [
    "d392cd27ab1a56d820b917a27118f150",
    "6da58085ed56a915c33c2b17dde33374",
  ],
  "internal.entitlement_for_post_eligible(uuid,uuid,uuid)": [
    "d3861dfcebe2d7e1d6955a0c549b2db3",
    "358a2848a09511e9e08dfc14cf29e392",
  ],
  "internal.my_posting_capacity()": [
    "9c37c3662b616409fceba1c16c160711",
    "c14be0e51631145d9ed8f98b4e3f53be",
  ],
  "internal.package_capacity(uuid)": [
    "4ede481c735b173be6c10a8e53be1eb9",
    "8096c44cd2dbf9a0bb98e7dd3a3b412a",
  ],
  "internal.get_my_billing()": [
    "d5a162ab5bd63b0fed7d6aa0e1a45600",
    "6560cebd01e588e6e90eced8e9814ff3",
  ],
  "internal.import_my_listing_drafts(uuid[])": [
    "1359a3f3e50b864d9df1f9c64eb31583",
    "c7e0087cb1dc135db5dddbe1c3e65a04",
  ],
  "internal.billing_payment_dto(private.payments)": [
    "a32bcd470c777335c68494d77250d07c",
    "6368a5cb0e33dcfe37c94e0f0250634b",
  ],
  "internal.manage_plan_member(uuid,text,text)": [
    "257a749908ba50efc7f86f77ce1702ff",
    "9926fcbd4311ab4bf1a55c796c69a5f1",
  ],
  "internal.add_lost_days(text,integer,text,uuid,uuid[])": [
    "8ea78c5bb7a5424cbde83df0b976daf0",
    "cc97e74de03eb12f68132ed1254e84ef",
  ],
  "internal.apply_provider_event(jsonb)": [
    "db7c1a08b3373651082bbad3162787e2",
    "03c04a78c70886d133dc1ef730abf59c",
  ],
  "internal.activate_staff_paid_payment(uuid,text)": [
    "d72247d95bd24c8bb67c0f6758378e0e",
    "bc7e02138937f3ddbec57641a374c1b6",
  ],
  "internal.get_my_slots()": [
    "6e3a3149cf2576ae2d66ab085cc8da58",
    "be3f22e7b6b6d201235a3cec14b35995",
  ],
  "internal.get_my_slots_v2()": [
    "ccd8613df13112af02b3d062cc0ea486",
    "8ff116ec778d74095440e0e091a9a491",
  ],
  "internal.get_my_frontend_posting_allowance_v2(text)": [
    "76cb38d3421bb1910b1cd40a2d85082c",
    "a6362fb52183ec8dd35d79257f6f0124",
  ],
  "internal.get_my_intro_trial()": [
    "150c9920805cf4d9abbf992e7c1260ee",
    "4a373ec1ae1640d12443df08e9b19dbd",
  ],
};
const FRESH = [
  "internal.slot_limit_key(uuid)",
  "internal.slot_approval_ends(uuid)",
  "internal.slot_payment_refusal(uuid,interval,boolean)",
  "internal.assert_slot_payment_allowed(uuid,interval,boolean)",
  "internal.slot_place_allowed(uuid,uuid)",
  "internal.lock_route_buyer(uuid)",
];
const NOT_APPLIED = /^posting route slots: update not applied; approvals: 0; open routes: 0$/;
const APPLIED = /^posting route slots: already applied; approvals: 0; open routes: 0$/;
const ENDS_FIRST = /posting_approval_ends_first/;

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "route-slots", title: "Posting route slots" },
  async ({ database, check, kit, world, admin, admin2 }) => {
    const { q, json, fails, member, staff, service, run } = kit;
    // The world replaces the ID check with a stand-in; these checks need the real one.
    q(REVIEWED_IDENTITY_SQL);
    // The two admins hold a full accepted review, which staff commands ask for.
    for (const [person, by, label] of [
      [admin, admin2, "route-slots-admin"],
      [admin2, admin, "route-slots-admin2"],
    ])
      q(`set session_replication_role=replica;
        delete from private.accepted_identity_facts where owner_id='${person.id}';
        delete from private.verification_phone_proofs where owner_id='${person.id}';
        delete from private.verification_localities where owner_id='${person.id}';
        set session_replication_role=origin;
        select vmtest.reviewed('${person.id}','${by.id}','${fingerprintOf(label)}');`);
    const gatherer = world.staffUser("route-slots-gatherer", "moderator");

    // ------------------------------------------------------------- people
    let phones = 0;
    /** A member with a checked phone and area, and no ID review. */
    const withoutId = (label) => {
      const phone = `+2783${String(++phones).padStart(7, "0")}`;
      const person = { ...world.user(label), phone };
      q(`set session_replication_role=replica;
        insert into private.verification_phone_proofs(owner_id,challenge_id,phone)
          values('${person.id}',gen_random_uuid(),'${phone}');
        insert into private.verification_localities(owner_id,province_id,city_id)
          values('${person.id}','gp','gp_johannesburg');`);
      return person;
    };
    const endReview = (person) =>
      q(`set session_replication_role=replica;
        update private.accepted_identity_facts set revoked_at=now() where owner_id='${person.id}';`);

    // ----------------------------------------------------------- commands
    const buySql = (owner, plan, slots = 1) =>
      member(
        owner,
        `select api.start_slot_checkout('${plan.id}',${slots},${plan.cents * slots},true);`
      );
    const buy = (owner, plan, slots) => json(buySql(owner, plan, slots)).payment_id;
    const slotsOf = (owner) =>
      q(`select coalesce(string_agg(id::text,',' order by starts_at,id),'') from private.entitlements
        where owner_id='${owner.id}' and status='active';`)
        .split(",")
        .filter(Boolean);
    const renewSql = (owner, plan, ids = slotsOf(owner).slice(0, 1)) =>
      member(
        owner,
        `select api.start_slot_renewal_checkout(array[${ids.map((id) => `'${id}'`).join(",")}]::uuid[],
          '${plan.id}',${plan.cents * ids.length},true);`
      );
    const claimSql = (owner, id) =>
      service(`select api.claim_checkout_request('${id}','${owner.id}');`);
    const settle = (id) => json(ozowNoticeSql(kit, id)).outcome;
    const pay = (owner, id) => {
      ozowOpen(kit, owner, id);
      return settle(id);
    };
    const payment = (id) =>
      json(`select jsonb_build_object('status',status,'delivery',fulfillment_status,
        'slots',(select count(*) from private.entitlements e where e.payment_id=p.id),
        'invoice',(select count(*) from private.invoices i where i.payment_id=p.id),
        'reconcile',(select count(*) from private.outbox_events o where o.subject_id=p.id
          and o.kind='payment_reconciliation_required')) from private.payments p where p.id='${id}';`);
    const RECORDED_FOR_REFUND = {
      status: "complete",
      delivery: "needs_reconciliation",
      slots: 0,
      invoice: 1,
      reconcile: 1,
    };
    const DELIVERED = {
      status: "complete",
      delivery: "fulfilled",
      slots: 1,
      invoice: 1,
      reconcile: 0,
    };
    const activateSql = (id) =>
      staff(
        admin,
        `select api.activate_staff_paid_payment('${id}','Synthetic activation reason');`
      );
    const mine = (owner) => json(member(owner, "select api.get_my_slots_v2();"));
    const mineV1 = (owner) => json(member(owner, "select api.get_my_slots();")).individual;
    const trial = (owner) => json(member(owner, "select api.get_my_intro_trial();")).status;
    const offer = (owner) =>
      json(member(owner, "select api.get_my_frontend_posting_allowance_v2('business');"))
        .trial_offer.eligible;
    /** A payment as the member's billing page gets it: its status and link to pay. */
    const listed = (person, id) => {
      const row = json(member(person, "select api.get_my_billing();")).payments.find(
        (entry) => entry.id === id
      );
      return [row.status, row.checkout_url];
    };
    const phoneOf = (person) =>
      q(`select phone from private.verification_phone_proofs where owner_id='${person.id}';`);
    const packageSql = (owner) => {
      const [plan, cents] = q(`select id,price_cents from private.plan_versions
        where internal.slot_package_plan(plan_code) and retired_at is null order by duration_days limit 1;`).split(
        "|"
      );
      return member(
        owner,
        `select api.start_package_checkout('${plan}',5,${Number(cents) * 5},true);`
      );
    };
    /** Days pass for one account: its slots started earlier. */
    const travel = (owner, days) =>
      q(`set session_replication_role=replica;
        update private.entitlements set starts_at=starts_at-interval '${days} days',ends_at=ends_at-interval '${days} days'
          where owner_id='${owner.id}';`);

    /** A command's answer without ids, times and references, or its error. */
    const outcome = (sql) => {
      const result = run(sql);
      if (result.status === 0)
        return JSON.parse(
          result.stdout
            .trim()
            .split("\n")
            .at(-1)
            .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f-]{22}/gi, "id")
            .replace(/"merchant_reference": *"[^"]+"/g, '"merchant_reference":"ref"')
            .replace(/"\d{4}-\d\d-\d\dT[^"]+"/g, '"time"')
        );
      const error = /ERROR:\s+([0-9A-Z]{5}): (.*)/.exec(result.stderr);
      const detail = /DETAIL:\s+(.*)/.exec(result.stderr);
      return `${error[1]} ${error[2].trim()}${detail ? ` (${detail[1].trim()})` : ""}`;
    };
    const views = (person) => [
      outcome(member(person, "select api.get_my_slots();")),
      outcome(member(person, "select api.get_my_slots_v2();")),
      outcome(member(person, "select api.get_my_intro_trial();")),
      outcome(member(person, "select api.get_my_frontend_posting_allowance_v2('business');")),
    ];
    /** Buying, renewing and paying, for members who have nothing to do with a route. */
    const everyone = (when) => {
      const seen = {};
      const reviewed = world.reviewedId(`slots-reviewed-${when}`, admin);
      const list = (seen.reviewed = [views(reviewed)]);
      list.push(outcome(buySql(reviewed, P30, 3)));
      const first = q(`select id from private.payments where owner_id='${reviewed.id}';`);
      list.push(pay(reviewed, first), outcome(buySql(reviewed, P180, 2)));
      list.push(outcome(renewSql(reviewed, P30)), views(reviewed));
      travel(reviewed, 20);
      list.push(views(reviewed), outcome(renewSql(reviewed, P180, slotsOf(reviewed))));
      const renewal = q(
        `select id from private.payments where owner_id='${reviewed.id}' and status='pending';`
      );
      list.push(pay(reviewed, renewal), payment(renewal), views(reviewed));
      list.push(outcome(buySql(reviewed, P30, 1)), outcome(buySql(reviewed, P30, 1)));
      // The ID review ends while a payment waits: delivered, as always.
      const waiting = q(
        `select id from private.payments where owner_id='${reviewed.id}' and status='pending';`
      );
      if (waiting) {
        ozowOpen(kit, reviewed, waiting);
        endReview(reviewed);
        list.push(outcome(claimSql(reviewed, waiting)).status, settle(waiting), payment(waiting));
      }
      list.push(outcome(buySql(reviewed, P30, 1)), views(reviewed));
      // More than the limit arrives, after an order that had run out: staff
      // cannot deliver it either.
      const over = world.reviewedId(`slots-over-${when}`, admin);
      const late = buy(over, P180, 3);
      ozowOpen(kit, over, late);
      q(`set session_replication_role=replica; update private.payments
        set checkout_expires_at=now()-interval '1 minute' where id='${late}';`);
      assert.equal(pay(over, buy(over, P30, 3)), "completed");
      assert.equal(settle(late), "complete_unfulfillable_target");
      fails(activateSql(late), "PT429", /slot_limit_reached/);
      seen.over = [payment(late), outcome(activateSql(late)), outcome(buySql(over, P30, 1))];
      const plain = withoutId(`slots-plain-${when}`);
      seen.plain = [views(plain), outcome(buySql(plain, P30))];
      const nobody = world.user(`slots-nobody-${when}`);
      seen.nobody = [views(nobody), outcome(buySql(nobody, P30))];
      return seen;
    };

    // --------------------------------------------- before, apply, the same
    let before;
    await check("before the update: what members and visitors get", () => {
      before = everyone("before");
      assert.equal(before.reviewed[2], "completed");
      assert.match(before.reviewed[3], /^PT429 you can hold at most 4/);
      assert.match(before.plain[1], /^PT412/);
      assert.match(before.nobody[1], /^PT412/);
    });
    await checkBodiesPreflightAndApply(kit, database, check, {
      label: LABEL,
      bodies: BODIES,
      notApplied: NOT_APPLIED,
      applied: APPLIED,
      rows: 2,
    });
    await check("after the update they get exactly the same", () => {
      assert.deepEqual(everyone("after"), before);
    });
    await check(
      "the slot identity of a person is not changed, and the new functions are closed",
      () => {
        assert.equal(
          functionBodyMd5(kit, "internal.individual_slot_identity(uuid)"),
          "4e4552c83cb629e96f1300060eeff16b"
        );
        for (const signature of [...FRESH, "internal.individual_slot_limit(text)"])
          for (const role of ["anon", "authenticated", "service_role"])
            assert.equal(
              q(`select has_function_privilege('${role}','${signature}','execute');`),
              "f"
            );
      }
    );
    await check("a repeated run and the rollback refuse a later body or setting", () => {
      for (const signature of [FRESH[0], "internal.get_my_intro_trial()"]) {
        const saved = q(`select pg_get_functiondef('${signature}'::regprocedure);`);
        q(saved.replace(/AS \$function\$/, "AS $function$\n  -- a later change"));
        for (const sql of [kit.step.sql, kit.rollbackSql]) fails(sql, "55000");
        q(saved);
        q(`grant execute on function ${signature} to anon;`);
        for (const sql of [kit.step.sql, kit.rollbackSql])
          fails(sql, "55000", /settings or grants/);
        q(`revoke execute on function ${signature} from anon;`);
      }
      q(
        "create function internal.synthetic_reader() returns text language sql as $$ select internal.slot_limit_key(null) $$;"
      );
      fails(kit.rollbackSql, "55000", /synthetic_reader/);
      q("drop function internal.synthetic_reader();");
      assert.match(kit.preflight()[0][1], APPLIED);
    });

    // --------------------------------------------- a route opened in this test
    const approve = (person, input = {}) => {
      const values = {
        owner_id: person.id,
        route: "shop_visit",
        approved_name: "Synthetic Corner Store",
        phone: person.phone,
        city_id: "gp_johannesburg",
        address_text: `${phones} Example Street ${person.id.slice(0, 8)}`,
        gathered_by: gatherer.id,
        approved_by: admin.id,
        ...input,
      };
      const names = Object.keys(values).filter((name) => values[name] !== null);
      q(`insert into private.posting_route_permissions(${names.join(",")},expires_at)
        values(${names.map((name) => sqlLiteral(values[name])).join(",")},now()+interval '12 months');`);
      return person;
    };
    let shops = 0;
    const shop = () => approve(withoutId(`slots-shop-${++shops}`));
    const company = () => {
      const person = withoutId(`slots-company-${++shops}`);
      return approve(person, {
        route: "company",
        address_text: null,
        registration_number: `2020/${String(shops).padStart(6, "0")}/07`,
        sign_in_email: person.email,
      });
    };
    const permission = (person, change) =>
      q(
        `update private.posting_route_permissions set ${change} where owner_id='${person.id}' and ended_at is null;`
      );
    const setMode = (mode, route = null) =>
      q(`insert into private.posting_route_settings(route,mode) select r,'${mode}' from unnest(array['shop_visit','company']) r
        where ${route ? `r='${route}'` : "true"} on conflict(route) do update set mode=excluded.mode;`);

    await check("both routes off: an approval sells nothing", () => {
      for (const person of [shop(), company()]) {
        fails(buySql(person, P30), "PT412");
        assert.equal(mine(person).individual.verified, false);
      }
    });
    q(`alter table private.posting_route_settings drop constraint posting_route_settings_mode_check;
      alter table private.posting_route_settings add constraint posting_route_settings_mode_check
        check (mode in ('off','existing_only','on'));`);
    setMode("on");

    await check("a shop holds one slot, a company five", () => {
      for (const [person, limit] of [
        [shop(), 1],
        [company(), 5],
      ]) {
        fails(buySql(person, P30, limit + 1), "PT429", new RegExp(`at most ${limit} `));
        const id = buy(person, P30, limit);
        assert.equal(pay(person, id), "completed");
        assert.deepEqual(payment(id), { ...DELIVERED, slots: limit });
        const { individual } = mine(person);
        assert.equal(individual.verified, true);
        assert.equal(individual.held, limit);
        assert.equal(individual.limit, limit);
        assert.equal(mineV1(person).limit, limit);
        assert.equal(mineV1(person).held, limit);
        fails(buySql(person, P30), "PT429");
      }
    });
    await check("a payment still open counts, and existing_only still sells", () => {
      setMode("existing_only");
      const person = shop();
      buy(person, P30);
      fails(buySql(person, P180), "PT429");
      setMode("on");
    });
    await check("a raised limit of an earlier ID review does not count for a shop", () => {
      const person = world.reviewedId("slots-raised", admin);
      person.phone = q(
        `select phone from private.verification_phone_proofs where owner_id='${person.id}';`
      );
      q(`set session_replication_role=replica; insert into private.individual_slot_limits(identity_hmac,slot_limit,reason,granted_by,ends_at)
        values('${person.fingerprint}',10,'Synthetic raised limit','${admin.id}',now()+interval '300 days');`);
      assert.equal(mine(person).individual.limit, 10);
      approve(person);
      assert.equal(mine(person).individual.limit, 10, "an accepted ID review comes first");
      endReview(person);
      assert.equal(mine(person).individual.limit, 1);
      fails(buySql(person, P30, 2), "PT429", /at most 1 /);
    });
    await check("no days beyond the approval: buying", () => {
      const person = shop();
      permission(person, "expires_at=now()+interval '179 days'");
      fails(buySql(person, P180), "PT409", ENDS_FIRST);
      const id = buy(person, P30);
      permission(person, "expires_at=now()+interval '30 days 1 hour'");
      fails(claimSql(person, id), "PT409", ENDS_FIRST);
      assert.equal(payment(id).status, "pending");
      permission(person, "expires_at=now()+interval '30 days 3 hours'");
      ozowOpen(kit, person, id);
      // Ozow's page is open: the 2 hours are there to be used.
      permission(person, "expires_at=now()+interval '30 days 5 minutes'");
      json(claimSql(person, id));
      permission(person, "expires_at=now()+interval '29 days 23 hours'");
      fails(claimSql(person, id), "PT409", ENDS_FIRST);
      assert.equal(settle(id), "complete_unfulfillable_target");
      assert.deepEqual(payment(id), RECORDED_FOR_REFUND);
      fails(activateSql(id), "PT409", ENDS_FIRST);
      // Renewed in time: staff can deliver it after all.
      permission(person, "expires_at=now()+interval '200 days'");
      json(activateSql(id));
      assert.equal(payment(id).slots, 1);
    });
    await check("no days beyond the approval: renewing", () => {
      const person = shop();
      assert.equal(pay(person, buy(person, P30)), "completed");
      travel(person, 25);
      permission(person, "expires_at=now()+interval '34 days'");
      assert.equal(mine(person).slots[0].renewable, false);
      fails(renewSql(person, P30), "PT409", ENDS_FIRST);
      permission(person, "expires_at=now()+interval '36 days'");
      assert.equal(mine(person).slots[0].renewable, true);
      fails(renewSql(person, P180), "PT409", ENDS_FIRST);
      const id = json(renewSql(person, P30)).payment_id;
      ozowOpen(kit, person, id);
      permission(person, "expires_at=now()+interval '34 days'");
      assert.equal(settle(id), "complete_unfulfillable_target");
      assert.deepEqual(payment(id), RECORDED_FOR_REFUND);
      permission(person, "expires_at=now()+interval '36 days'");
      json(activateSql(id));
      const [current, next] = slotsOf(person);
      assert.equal(
        q(`select n.starts_at=c.ends_at from private.entitlements c,private.entitlements n
          where c.id='${current}' and n.id='${next}';`),
        "t"
      );
      assert.equal(mine(person).individual.held, 1);
    });
    await check(
      "money that arrives after a stop, pause, end, expiry, phone change or switch-off",
      () => {
        const stopped = "Synthetic reason for this change";
        for (const [name, change, undo] of [
          ["paused", (p) => permission(p, `paused_at=now(),pause_reason='${stopped}'`)],
          ["stopped", (p) => permission(p, `stopped_at=now(),stop_reason='${stopped}'`)],
          ["ended", (p) => permission(p, `ended_at=now(),end_reason='${stopped}'`)],
          [
            "expired",
            (p) =>
              permission(
                p,
                "granted_at=now()-interval '40 days',expires_at=now()-interval '1 day'"
              ),
          ],
          [
            "another phone",
            (p) =>
              q(`set session_replication_role=replica;
              update private.verification_phone_proofs set phone='+27849999${String(++phones).padStart(3, "0")}' where owner_id='${p.id}';`),
          ],
          ["switched off", () => setMode("off"), () => setMode("on")],
        ]) {
          const person = shop();
          const id = buy(person, P30);
          ozowOpen(kit, person, id);
          change(person);
          fails(claimSql(person, id), "PT409", ENDS_FIRST);
          assert.equal(settle(id), "complete_unfulfillable_target", name);
          assert.deepEqual(payment(id), RECORDED_FOR_REFUND, name);
          fails(activateSql(id), "PT409", ENDS_FIRST);
          fails(buySql(person, P30), "PT412");
          const { individual } = mine(person);
          assert.deepEqual([individual.verified, individual.limit], [false, 1], name);
          undo?.();
        }
      }
    );
    await check("an accepted ID review afterwards: its own limit, and no end", () => {
      const person = shop();
      const id = buy(person, P30);
      ozowOpen(kit, person, id);
      q(`set session_replication_role=replica; delete from private.verification_phone_proofs where owner_id='${person.id}';
        delete from private.verification_localities where owner_id='${person.id}';
        set session_replication_role=origin;
        select vmtest.reviewed('${person.id}','${admin.id}','${fingerprintOf("slots-later-id")}');`);
      permission(person, "expires_at=now()+interval '1 day'");
      assert.equal(settle(id), "completed");
      assert.equal(mine(person).individual.limit, 4);
      assert.equal(pay(person, buy(person, P180, 3)), "completed");
      assert.equal(mine(person).individual.held, 4);
      // The ID review ends: back to the approval, one slot, no new sale.
      endReview(person);
      assert.equal(mine(person).individual.limit, 1);
    });
    await check("no free week, package, invoice, credit or raised limit", () => {
      const person = shop();
      assert.equal(trial(person), "unavailable");
      assert.equal(offer(person), false);
      assert.equal(trial(withoutId("slots-new")), "available");
      const post = world.post(person, "business", "business");
      fails(member(person, `reset role; select internal.queue_intro_trial('${post}');`), "PT402");
      q(`insert into private.slot_package_sales(singleton,on_sale,reason) values(true,true,'Synthetic package sale')
        on conflict(singleton) do update set on_sale=true,reason=excluded.reason;`);
      const review = /ID review/;
      fails(packageSql(person), "PT412", review);
      const staffTried = (sql, code) => fails(staff(admin, sql), code, review);
      staffTried(
        `select api.staff_set_individual_slot_limit('${person.id}',10,now()+interval '60 days','Synthetic raised limit');`,
        "PT409"
      );
      staffTried(
        `select api.issue_staff_invoice('${person.email}',30,1,7,'Synthetic invoice reason',gen_random_uuid());`,
        "PT412"
      );
      staffTried(
        `select api.give_free_credit('${person.email}',1,30,'Synthetic credit reason');`,
        "PT409"
      );
      assert.equal(kit.count(`private.entitlements where owner_id='${person.id}'`), 0);
      assert.equal(mine(person).individual.limit, 1);
    });
    await check(
      "slots bought before a change to a shop approval: never two at a time by renewing",
      () => {
        // Two slots of an ID review that end three days apart.
        const person = world.reviewedId("slots-staggered", admin);
        person.phone = phoneOf(person);
        assert.equal(pay(person, buy(person, P30)), "completed");
        travel(person, 3);
        assert.equal(pay(person, buy(person, P30)), "completed");
        travel(person, 25); // 2 and 5 days left
        const [first, second] = slotsOf(person);
        approve(person);
        endReview(person);
        // The second still runs when the first would start again.
        fails(renewSql(person, P30, [first]), "PT429", /posting_approval_limit/);
        // Renewing the one that ends last leaves one slot at a time.
        assert.equal(pay(person, json(renewSql(person, P30, [second])).payment_id), "completed");
        travel(person, 6);
        assert.equal(mine(person).individual.held, 1);
      }
    );
    await check(
      "an order opened with an ID review is refused when only a shop approval is left",
      () => {
        const opened = (label, slots) => {
          const person = world.reviewedId(label, admin);
          person.phone = phoneOf(person);
          const id = buy(person, P30, slots);
          ozowOpen(kit, person, id);
          return { person, id };
        };
        const four = opened("slots-four", 4);
        const invoice = (() => {
          // A real staff invoice, opened at Ozow.
          const person = world.reviewedId("slots-invoice", admin);
          person.phone = phoneOf(person);
          const issued = json(
            staff(
              admin,
              `select api.issue_staff_invoice('${person.email}',30,1,7,'Synthetic invoice reason',gen_random_uuid());`
            )
          );
          json(
            member(
              person,
              `select api.save_my_invoice_billing('${issued.invoice_number}',1,'Fixture Traders','1 Example Road',null);`
            )
          );
          const id = json(
            member(
              person,
              `select api.start_invoice_payment('${issued.invoice_number}',${issued.total_cents},true);`
            )
          ).payment_id;
          ozowOpen(kit, person, id);
          return { person, id, number: issued.invoice_number };
        })();
        const old = opened("slots-old-plan", 1);
        q(
          `set session_replication_role=replica; delete from private.payment_lines where payment_id='${old.id}';`
        );
        for (const [{ person, id }, code, reason] of [
          [four, "PT429", /posting_approval_limit/],
          [invoice, "PT409", /posting_approval_other_order/],
          [old, "PT409", /posting_approval_other_order/],
        ]) {
          assert.match(listed(person, id)[1], /^https:/);
          approve(person);
          endReview(person);
          fails(claimSql(person, id), code, reason);
          // Still listed, to check or cancel, without a link to pay it.
          assert.deepEqual(listed(person, id), ["pending", null]);
          assert.equal(settle(id), "complete_unfulfillable_target");
          assert.deepEqual(payment(id), RECORDED_FOR_REFUND);
          fails(activateSql(id), code, reason);
        }
        // The customer's own invoice is settled by that payment.
        assert.equal(
          q(
            `select status,payment_id='${invoice.id}',paid_at is not null from private.customer_invoices where invoice_number='${invoice.number}';`
          ),
          "paid|t|t"
        );
      }
    );
    await check("an approval that ends while Ozow prepares its page: no link", () => {
      const person = shop();
      const id = buy(person, P30);
      const lease = json(claimSql(person, id));
      permission(person, "stopped_at=now(),stop_reason='Synthetic stop at once'");
      fails(
        service(
          `select api.complete_checkout_request('${id}','${person.id}','${lease.claim_token}','req-${id}','https://one.ozow.com/checkout/req-${id}');`
        ),
        "PT409",
        ENDS_FIRST
      );
      assert.equal(q(`select checkout_url is null from private.payments where id='${id}';`), "t");
    });
    await check("two orders opened with an ID review: a shop may pay only one of them", () => {
      const person = world.reviewedId("slots-two-open", admin);
      person.phone = phoneOf(person);
      const [one, two] = [buy(person, P30), buy(person, P180)];
      for (const id of [one, two]) ozowOpen(kit, person, id);
      approve(person);
      endReview(person);
      for (const id of [one, two]) fails(claimSql(person, id), "PT429", /posting_approval_limit/);
      assert.deepEqual(listed(person, one), ["pending", null]);
      q(
        `update private.payments set status='cancelled',status_changed_at=now() where id='${two}';`
      );
      assert.match(listed(person, one)[1], /^https:/);
      json(claimSql(person, one));
      assert.equal(settle(one), "completed");
    });
    await check(
      "two renewals opened with an ID review: the one that is paid and fits is delivered",
      () => {
        const person = world.reviewedId("slots-two-renewals", admin);
        person.phone = phoneOf(person);
        assert.equal(pay(person, buy(person, P30)), "completed");
        travel(person, 3);
        assert.equal(pay(person, buy(person, P30)), "completed");
        travel(person, 25); // 2 and 5 days left
        const [first, second] = slotsOf(person);
        const early = json(renewSql(person, P30, [first])).payment_id;
        const late = json(renewSql(person, P180, [second])).payment_id;
        for (const id of [early, late]) ozowOpen(kit, person, id);
        approve(person);
        endReview(person);
        assert.equal(settle(late), "completed", "the other order is not paid");
        assert.equal(settle(early), "complete_unfulfillable_target");
        fails(activateSql(early), "PT429", /posting_approval_limit/);
      }
    );
    await check("a refund on its way stops staff activation", () => {
      const person = shop();
      const id = buy(person, P30);
      ozowOpen(kit, person, id);
      permission(person, "paused_at=now(),pause_reason='Synthetic pause'");
      assert.equal(settle(id), "complete_unfulfillable_target");
      permission(person, "paused_at=null,pause_reason=null");
      const refund = randomUUID();
      q(`set session_replication_role=replica; insert into private.payment_refund_requests(id,payment_id,account_id,kind,channel,reason_code,reason,ozow_transaction_id,
          ozow_reference,amount_cents,recorded_before_cents,needs_approval,status,requested_by,approved_at)
        select '${refund}',id,owner_id,'refunded','api','billing_error','Synthetic refund reason',gen_random_uuid(),
          'vm-refund-${refund}',amount_cents,0,false,'approved','${admin.id}',now() from private.payments where id='${id}';`);
      fails(activateSql(id), "PT409", /refund_in_flight/);
      assert.equal(slotsOf(person).length, 0);
    });
    const daysSql = (person, days) =>
      staff(
        admin,
        `select api.add_lost_days('${person.email}',${days},'Synthetic lost days',gen_random_uuid());`
      );
    await check("added days stay inside the approval, also beside a renewal", async () => {
      const person = shop();
      assert.equal(pay(person, buy(person, P30)), "completed");
      permission(person, "expires_at=now()+interval '35 days'");
      fails(daysSql(person, 10), "PT409", ENDS_FIRST);
      json(daysSql(person, 3));
      assert.equal(mine(person).slots[0].renew_opens_at, null, "no later renewal fits");
      // Both orders at the same moment: one waits for the other, nothing passes the end.
      const { session, sessionAfter } = psqlSessions(database);
      const holding = (sql) => `begin; ${sql} reset role; select pg_sleep(2); commit;`;
      const renewing = () => {
        const other = shop();
        assert.equal(pay(other, buy(other, P30)), "completed");
        travel(other, 20);
        permission(other, "expires_at=now()+interval '45 days'");
        const id = json(renewSql(other, P30)).payment_id;
        ozowOpen(kit, other, id);
        return { other, id };
      };
      const one = renewing();
      const [added, late] = await Promise.all([
        session(holding(daysSql(one.other, 10))),
        sessionAfter(700, ozowNoticeSql(kit, one.id)),
      ]);
      assert.equal(added.status, 0, added.stderr);
      assert.equal(late.status, 0, late.stderr);
      assert.deepEqual(payment(one.id), RECORDED_FOR_REFUND);
      const two = renewing();
      const [paid, refused] = await Promise.all([
        session(holding(ozowNoticeSql(kit, two.id))),
        sessionAfter(700, daysSql(two.other, 10)),
      ]);
      assert.equal(paid.status, 0, paid.stderr);
      assert.match(refused.stderr, ENDS_FIRST);
      assert.equal(
        kit.count(`private.entitlements e join private.posting_route_permissions r on r.owner_id=e.owner_id
          where e.ends_at>r.expires_at and e.owner_id in('${person.id}','${one.other.id}','${two.other.id}')`),
        0
      );
    });
    await check("no place in another member's package", () => {
      const seller = world.reviewedId("slots-package-owner", admin);
      assert.equal(pay(seller, json(packageSql(seller)).payment_id), "completed");
      const [grant] = slotsOf(seller);
      const pkg = q(`select package_id from private.entitlements where id='${grant}';`);
      const invite = (person) =>
        json(member(seller, `select api.manage_plan_member('${grant}','add','${person.email}');`));
      const reports = (person) => {
        const capacity = json(member(person, "select api.my_posting_capacity();")).capacity;
        const billing = json(member(person, "select api.get_my_billing();"));
        return [
          capacity,
          billing.entitlements.reduce((sum, entry) => sum + entry.slot_capacity, 0),
          Number(q(`select internal.draft_allowance('${person.id}');`)) - 5,
        ];
      };
      const importSql = (person) =>
        member(person, "select api.import_my_listing_drafts(array[gen_random_uuid()]);");
      const acceptSql = (person) =>
        member(person, `select api.manage_plan_member('${pkg}','accept',null);`);
      const allowance = (person) =>
        json(member(person, "select api.get_my_frontend_posting_allowance_v2('business');"))
          .capacity;
      const eligible = (person, post) =>
        q(`select internal.entitlement_for_post_eligible('${grant}','${post}','${person.id}');`);
      const person = shop();
      invite(person);
      fails(acceptSql(person), "PT409", /package_team_not_available/);
      // An accepted ID review comes first, also beside an approval.
      const both = world.reviewedId("slots-both", admin);
      both.phone = phoneOf(both);
      approve(both);
      invite(both);
      json(acceptSql(both));
      assert.equal(allowance(both), 5);
      // Someone who joined first and got the approval later.
      const joined = withoutId("slots-joined");
      const post = world.post(joined, "business", "business");
      invite(joined);
      json(acceptSql(joined));
      assert.deepEqual([allowance(joined), eligible(joined, post)], [5, "t"]);
      assert.deepEqual(reports(joined), [5, 5, 5]);
      json(importSql(joined));
      approve(joined);
      assert.deepEqual([allowance(joined), eligible(joined, post)], [0, "f"]);
      fails(member(joined, `reset role; select internal.activate_post('${post}');`), "PT402");
      assert.deepEqual(reports(joined), [0, 0, 0]);
      fails(importSql(joined), "PT402", /package_required/);
      // Its own package and free credit of an earlier ID review: the same.
      seller.phone = phoneOf(seller);
      const credited = world.reviewedId("slots-credited", admin);
      credited.phone = phoneOf(credited);
      json(
        staff(
          admin,
          `select api.give_free_credit('${credited.email}',2,30,'Synthetic credit reason');`
        )
      );
      for (const [owner, places] of [
        [seller, 5],
        [credited, 2],
      ]) {
        const own = world.post(owner, "business", "business");
        assert.deepEqual([allowance(owner), ...reports(owner)], [places, places, places, places]);
        approve(owner);
        endReview(owner);
        assert.deepEqual([allowance(owner), ...reports(owner)], [0, 0, 0, 0]);
        fails(member(owner, `reset role; select internal.activate_post('${own}');`), "PT402");
      }
    });
    await check("two orders at the same moment sell one slot", async () => {
      const person = shop();
      const { session } = psqlSessions(database);
      const results = await Promise.all([
        session(buySql(person, P30)),
        session(buySql(person, P180)),
      ]);
      assert.deepEqual(results.map((r) => r.status === 0).sort(), [false, true]);
      assert.match(results.find((r) => r.status !== 0).stderr, /PT429/);
    });
    await check(
      "a stop at the same moment as the payment: never a slot after the stop",
      async () => {
        const person = shop();
        const id = buy(person, P30);
        ozowOpen(kit, person, id);
        const { session, sessionAfter } = psqlSessions(database);
        const [stop, notice] = await Promise.all([
          // As every later command does: the person's lock first.
          session(`begin; select internal.lock_evidence_subject('${person.id}');
          update private.posting_route_permissions set stopped_at=now(),stop_reason='Synthetic stop at once'
            where owner_id='${person.id}'; select pg_sleep(2); commit;`),
          sessionAfter(700, ozowNoticeSql(kit, id)),
        ]);
        assert.equal(stop.status, 0, stop.stderr);
        assert.equal(notice.status, 0, notice.stderr);
        assert.deepEqual(payment(id), RECORDED_FOR_REFUND);
      }
    );

    // --------------------------------------------------------- the way back
    await check("the rollback refuses while records exist and works without them", () => {
      fails(kit.rollbackSql, "55000", /records exist/);
      q(`set session_replication_role=replica; delete from private.posting_route_permissions;`);
      fails(kit.rollbackSql, "55000", /records exist/); // the open routes
      q(`delete from private.posting_route_settings;
        alter table private.posting_route_settings drop constraint posting_route_settings_mode_check;
        alter table private.posting_route_settings add constraint posting_route_settings_mode_check check (mode = 'off');`);
      applySteps(database, [{ label: "rollback", sql: kit.rollbackSql }]);
      assert.match(kit.preflight()[0][1], NOT_APPLIED);
      for (const [signature, [reviewed]] of Object.entries(BODIES))
        assert.equal(functionBodyMd5(kit, signature), reviewed, signature);
      assert.deepEqual(everyone("rolled-back"), before);
      applySteps(database, kit.steps.slice(kit.index));
      assert.equal(kit.count("private.posting_route_settings where mode<>'off'"), 0);
    });
  }
);
