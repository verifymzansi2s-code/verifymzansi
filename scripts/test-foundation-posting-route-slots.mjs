#!/usr/bin/env node
// Behaviour checks for 20261231141500_posting_route_slots.sql: an account with a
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

const UPDATE = "20261231141500_posting_route_slots.sql";
const LABEL = "posting route slots";
const BODIES = {
  "internal.individual_slot_limit(text)": [
    "90ecd5c02572cc9831468458f3ae0e2d",
    "5aeed8d49288da50d83bfa6c01a0f529",
  ],
  "internal.start_slot_checkout(uuid,integer,bigint,boolean)": [
    "c8035d1400d4786ded224cbfda9b0864",
    "6e02b9d9cd768379bce6872c698c25ad",
  ],
  "internal.start_slot_renewal_checkout(uuid[],uuid,bigint,boolean)": [
    "4c9ceef45be61e47ec685d82e8392c96",
    "623f76a6138f11dc1a24b9b3dae9d2cd",
  ],
  "internal.claim_checkout_request(uuid,uuid)": [
    "d4888cb474ab79f2743c63d5adb52912",
    "8539d43377b74b80450ed8d98dbe37ec",
  ],
  "internal.apply_provider_event(jsonb)": [
    "db7c1a08b3373651082bbad3162787e2",
    "8c49e0364225fc1a2ca7351042750607",
  ],
  "internal.activate_staff_paid_payment(uuid,text)": [
    "d72247d95bd24c8bb67c0f6758378e0e",
    "8fcd9fb167f3c9fedf6c47219d32ae64",
  ],
  "internal.get_my_slots()": [
    "6e3a3149cf2576ae2d66ab085cc8da58",
    "be3f22e7b6b6d201235a3cec14b35995",
  ],
  "internal.get_my_slots_v2()": [
    "ccd8613df13112af02b3d062cc0ea486",
    "fb1a03e9a826f57939344818f8f9a7dd",
  ],
  "internal.get_my_frontend_posting_allowance_v2(text)": [
    "76cb38d3421bb1910b1cd40a2d85082c",
    "6561f5e8d4424b188e2fd5c0fe1cb6c7",
  ],
  "internal.get_my_intro_trial()": [
    "150c9920805cf4d9abbf992e7c1260ee",
    "4a373ec1ae1640d12443df08e9b19dbd",
  ],
};
const FRESH = [
  "internal.slot_limit_key(uuid)",
  "internal.slot_approval_ends(uuid)",
  "internal.slot_payment_within_approval(uuid,interval)",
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
      // More than the limit arrives: staff cannot deliver it either.
      const over = world.reviewedId(`slots-over-${when}`, admin);
      const [early, late] = [buy(over, P30, 1), buy(over, P180, 3)];
      for (const id of [early, late]) ozowOpen(kit, over, id);
      seen.over = [settle(early), settle(late), payment(late), outcome(buySql(over, P30, 1))];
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
      const plan =
        q(`select id from private.plan_versions where internal.slot_package_plan(plan_code)
        and retired_at is null order by duration_days limit 1;`);
      assert.match(
        run(member(person, `select api.start_package_checkout('${plan}',5,50000,true);`)).stderr,
        /ERROR:\s+PT4(03|12):/
      );
      fails(
        staff(
          admin,
          `select api.staff_set_individual_slot_limit('${person.id}',10,now()+interval '60 days','Synthetic raised limit');`
        ),
        "PT409",
        /ID review must be accepted first/
      );
      assert.equal(kit.count(`private.entitlements where owner_id='${person.id}'`), 0);
      assert.equal(mine(person).individual.limit, 1);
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
