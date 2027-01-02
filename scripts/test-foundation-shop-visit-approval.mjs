#!/usr/bin/env node
// Behaviour checks for 20270102180000_shop_visit_approval.sql: the calls after a
// shop visit, the approval, and posts that return only while the account posts
// on what it posted on when they were approved. The commands have no grant; the
// checks call them as the person would once a later update gives them a door,
// and open the route only in this throwaway database.
//
//   node --import tsx scripts/test-foundation-shop-visit-approval.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  CLOSE_SHOP_VISITS,
  OPEN_SHOP_VISITS,
  createLivePosts,
  shopApprovalWorld,
  shopVisitWorld,
  useReviewedIdentity,
} from "./lib/foundation-shop-visit-world.mjs";
import {
  checkBodiesPreflightAndApply,
  fingerprintOf,
  psqlSessions,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20270102180000_shop_visit_approval.sql";
const LABEL = "shop visit approval";
const BODIES = {
  "internal.capture_frontend_post_approval()": [
    "b5a03ac6080892c1ee8f6f7f261d5fa6",
    "091d2103843c3ea8cedd6c9b501b7d2b",
  ],
  "internal.execute_my_frontend_post_action(uuid,uuid,integer,text,text,text)": [
    "e5340558846c62f3542344333ede7a13",
    "5484a6e4d24fed60784aa0b8e6988b6f",
  ],
  "internal.lift_frontend_content_hold(uuid,uuid,text)": [
    "2047c21613b05a62ba69cbe4d5cfad63",
    "cdd8179189715a25c51d5546c9abc19f",
  ],
  "internal.manage_plan_member(uuid,text,text)": [
    "9926fcbd4311ab4bf1a55c796c69a5f1",
    "f031254efd8633995241d9e2501b30b1",
  ],
  "internal.give_free_credit(text,integer,integer,text)": [
    "e883d90c03704304dec1321f365c0f0a",
    "346399cd2e25f77c63d780be5fb57f79",
  ],
  "internal.create_verification_phone_challenge(uuid,text,text)": [
    "ba09d4443ff6f61787a12f80bd07e6c8",
    "cb6ec4a1e11994532f2958355815842b",
  ],
  "internal.finalize_verification_phone(uuid,uuid,text)": [
    "ee0f0b3ff5a0b1f335e673e4f33f72e7",
    "5d82d5a5fd81273a42f58de82315fc4d",
  ],
  "internal.confirm_verification_locality(text,text)": [
    "5ea492873789b57cd54b0ff7bcfe07e8",
    "5b75cd023d02e22fabaf787c0ff882c3",
  ],
  "internal.posting_route_retention_step(text,uuid,uuid)": [
    "6df82ee67e9e65ec651a9b945dd0dfbb",
    "53a69c56b19578181962207b53365b6e",
  ],
  "internal.run_slot_renewals(integer)": [
    "743a4aed375e1f401142000ebe09fd22",
    "e1b4e3334d41d439a011b12ab6f3a750",
  ],
};
const FRESH = [
  "internal.posting_route_account_clear(uuid)",
  "internal.posting_basis(uuid)",
  "internal.pause_posting_route_posts(uuid)",
  "internal.posting_route_details_held(uuid)",
  "internal.view_posting_route_photo(uuid,uuid)",
  "internal.record_posting_route_call(uuid,integer,text,boolean,text)",
  "internal.choose_posting_route_spot_check(uuid)",
  "internal.approve_posting_route_visit(uuid,integer)",
  "internal.invite_posting_route_renewal(uuid)",
  "internal.open_posting_route_phone_change(uuid,text)",
  "internal.posting_route_phone_change_open(uuid)",
  "internal.record_posting_route_spot_check(uuid,boolean,text)",
  "internal.end_posting_route_approval(uuid,text)",
];
const NOT_APPLIED = /^shop visit approval: update not applied; approvals: 0; open routes: 0$/;
const APPLIED = /^shop visit approval: already applied; approvals: 0; open routes: 0$/;

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "shop-visit-approval", title: "Shop visit approval" },
  async ({ database, check, kit, world, admin, admin2 }) => {
    const { q, json, staff, member, service, fails } = kit;
    useReviewedIdentity(kit, admin, admin2);
    createLivePosts(kit);
    const livePost = (p) => q(`select vmtest.live_post('${p.id}','${admin.id}');`);
    const status = (id) =>
      q(`select status||' '||coalesce(status_reason,'-') from private.posts where id='${id}';`);
    const revision = (id) => q(`select revision from private.posts where id='${id}';`);
    const putBack = (p, id) =>
      json(
        member(
          p,
          `select api.execute_my_frontend_post_action('${randomUUID()}','${id}',${revision(id)},'reactivate','business','business');`
        )
      ).status;
    const pause = (id) =>
      q(`update private.posts set status='paused',revision=revision+1 where id='${id}';`);
    const member1 = (label) => {
      const one = world.reviewedId(label, admin);
      const id = livePost(one);
      pause(id);
      return [putBack(one, id), status(id)];
    };
    /** A package that runs, with its grant. */
    const runningPackage = (label) => {
      const p = { o: world.reviewedId(label, admin), id: randomUUID(), entitlement: randomUUID() };
      const pay = randomUUID();
      q(`set session_replication_role=replica;
        insert into private.slot_packages(id,owner_id,term_days,slot_count) values('${p.id}','${p.o.id}',30,5);
        insert into private.payments(id,owner_id,product_kind,plan_version_id,amount_cents,currency,snapshot,status,fulfillment_status,completed_at,provider_transaction_id)
          select '${pay}','${p.o.id}','plan',id,5000,'ZAR','{}','complete','fulfilled',now(),'synthetic-${pay.slice(0, 8)}' from private.plan_versions limit 1;
        insert into private.payment_lines(id,payment_id,line_number,plan_version_id,amount_cents) select '${pay}','${pay}',1,id,5000 from private.plan_versions limit 1;
        insert into private.entitlements(id,owner_id,source,payment_id,payment_line_id,package_id,slot_capacity,max_photos,max_videos,starts_at,ends_at)
          values('${p.entitlement}','${p.o.id}','retail_paid','${pay}','${pay}','${p.id}',5,10,1,now()-interval '1 day',now()+interval '20 days');`);
      return p;
    };
    /** What other replaced commands answer an ordinary member. */
    const ordinary = (label) => {
      const answers = [];
      const said = (sql) => {
        const r = kit.run(sql);
        answers.push(
          r.status
            ? (/ERROR: +(\S+: [^\n]+)/.exec(r.stderr)?.[1] ?? "failed")
            : r.stdout.trim().replace(/[0-9a-f-]{36}|20\d\d-\d\d-\d\d[T ][\d:.+Z]+/g, "…")
        );
        return r;
      };
      const p = world.reviewedId(`${label}-id`, admin);
      const plain = world.user(`${label}-plain`);
      let k = 0;
      const phone = (who, number, hash = `${"k".repeat(40)}${label}${++k}`) => {
        const r = said(
          service(
            `select api.create_verification_phone_challenge('${who.id}','${number}','${hash}');`
          )
        );
        const c = /"challenge_id": ?"([0-9a-f-]{36})"/.exec(r.stdout)?.[1];
        if (!c) return;
        q(`update private.verification_phone_challenges set attempts=1 where id='${c}';`);
        const end = service(
          `select api.finalize_verification_phone('${who.id}','${c}','${hash}');`
        );
        said(end);
        said(end);
      };
      const later = () =>
        q(
          `set session_replication_role=replica;update private.verification_phone_proofs set contact_changed_at=now()-interval '20 days' where owner_id in('${p.id}','${plain.id}');delete from private.verification_phone_challenges where owner_id in('${p.id}','${plain.id}') and verified_at is null;`
        );
      const base = label === "compat-a" ? "+2783555010" : "+2783555020";
      phone(plain, `${base}1`);
      later();
      // Without an ID review no change; with one, after 15 days only.
      phone(plain, `${base}2`);
      phone(p, `${base}3`);
      phone(p, `${base}4`);
      later();
      phone(p, `${base}5`);
      const pack = runningPackage(`${label}-team`);
      for (const who of [p, plain]) {
        q(
          `insert into private.package_team_invites(package_id,member_id) values('${pack.id}','${who.id}');`
        );
        said(member(who, `select api.manage_plan_member('${pack.entitlement}','accept',null);`));
      }
      const mail = (who) => q(`select email from auth.users where id='${who.id}';`);
      for (const who of [world.reviewedId(`${label}-credit`, admin), plain])
        said(
          staff(admin, `select api.give_free_credit('${mail(who)}',1,7,'Synthetic credit reason');`)
        );
      said(service("select api.run_slot_renewals(100);"));
      return answers.map((x) =>
        x
          .replaceAll(label, "L")
          .replaceAll(base, "+phone")
          .replace(/v\d+[^ "]*@/g, "@")
      );
    };
    let before;
    let usual;
    await check("before the update: what the other commands answer a member", () => {
      usual = ordinary("compat-a");
      assert.ok(usual.filter((x) => x.includes('"verified"')).length >= 4, usual.join("\n"));
    });
    await check("before the update: a member puts an unchanged post back", () => {
      before = member1("approval-before");
      assert.equal(before[0], "live");
    });
    await checkBodiesPreflightAndApply(kit, database, check, {
      label: LABEL,
      bodies: BODIES,
      notApplied: NOT_APPLIED,
      applied: APPLIED,
      rows: 2,
    });
    await check("for members nothing changes", () =>
      assert.deepEqual(member1("approval-after"), before)
    );
    await check("the other commands answer a member as before", () =>
      assert.deepEqual(ordinary("compat-b"), usual)
    );
    await check("the rollback refuses while a post still says what it was approved on", () => {
      const id = livePost(world.reviewedId("approval-rollback", admin));
      const set = (value) =>
        q(
          `update private.frontend_post_approval_snapshots set basis=${value} where post_id='${id}';`
        );
      set("gen_random_uuid()");
      fails(kit.rollbackSql, "55000", /records exist/);
      set("null");
    });
    await check("nobody can call the new commands", () => {
      for (const role of ["anon", "authenticated", "service_role"])
        for (const f of FRESH)
          assert.equal(q(`select has_function_privilege('${role}','${f}','execute');`), "f");
    });
    await check("a repeated run and the rollback refuse a later change", () => {
      for (const [damage, repair] of [
        [
          `grant execute on function ${FRESH[0]} to anon;`,
          `revoke execute on function ${FRESH[0]} from anon;`,
        ],
        [
          "alter table private.frontend_post_approval_snapshots alter column basis set default gen_random_uuid();",
          "alter table private.frontend_post_approval_snapshots alter column basis drop default;",
        ],
      ]) {
        q(damage);
        assert.match(kit.preflight()[0][1], /unexpected state/);
        for (const sql of [kit.step.sql, kit.rollbackSql]) fails(sql, "55000");
        q(repair);
        assert.match(kit.preflight()[0][1], APPLIED);
      }
    });
    q(OPEN_SHOP_VISITS);
    const w = shopVisitWorld(kit, world, admin, admin2);
    const { visitor, visitor2, inside, call, no, row, events, CHANGED, STAFF } = w;
    const { visited, view, callSql, called, approveSql, approve, permission } = shopApprovalWorld(
      kit,
      w,
      admin
    );
    const NOT_CLEAR = /posting_route_not_clear/;

    await check("the calls: a number first, the video on a later day after the photo", () => {
      const v = visited("approval-calls");
      no(admin, callSql(v, "number", true, "null"), /22023/);
      no(admin, callSql(v, "number", true, "'Number 8001015009087'"), /22023/);
      no(admin, callSql(v, "video", true, "'x y z'"), /22023/);
      no(visitor, callSql(v, "number"), /42501/);
      assert.equal(call(admin, callSql(v, "number")).state, "calling");
      no(admin, callSql(v, "video"), /posting_route_call_early/);
      view(v, admin, v.photos[1]);
      no(admin, callSql(v, "video"), /posting_route_call_early/);
      view(v, admin2);
      no(admin, callSql(v, "video"), /posting_route_call_early/);
      const seen = view(v);
      // A number that was not confirmed is no number: the video waits.
      call(admin, callSql(v, "number", false));
      no(admin, callSql(v, "video"), /posting_route_calls/);
      call(admin, callSql(v, "number"));
      assert.equal(seen.owner_shown, true);
      assert.match(seen.word, /^[A-Z]+ \d{4}$/);
      q(
        `set session_replication_role=replica;update private.posting_route_cases set visit_at=date_trunc('hour',now()) where id='${v.id}';`
      );
      no(admin, callSql(v, "video"), /posting_route_call_early/);
      q(
        `set session_replication_role=replica;update private.posting_route_cases set visit_at=visit_at-interval '1 day' where id='${v.id}';`
      );
      call(admin, callSql(v, "video"));
      assert.equal((events(v).match(/photo_viewed/g) ?? []).length, 3);
    });
    await check("who may look at a photo", () => {
      const v = visited("approval-photo");
      const other = visited("approval-photo2");
      assert.equal(view(v, visitor).artifact_id, v.photos[0]);
      for (const p of [visitor2, v.o])
        no(p, `view_posting_route_photo('${v.id}','${v.photos[0]}')`, /42501/);
      no(admin, `view_posting_route_photo('${v.id}','${other.photos[0]}')`, /PT404/);
      q(
        `set session_replication_role=replica;update private.evidence_artifacts set retain_until=now()-interval '1 minute' where id='${v.photos[1]}';`
      );
      no(admin, `view_posting_route_photo('${v.id}','${v.photos[1]}')`, /PT404/);
    });
    await check("the limit of calls", () => {
      // LIM-F-record_posting_route_call: 10 calls.
      const v = visited("approval-limit");
      for (let i = 0; i < 10; i++) call(admin, callSql(v, "number", false));
      no(admin, callSql(v, "number"), /PT429/);
    });
    await check("an approval holds what was written down, and the person moves to it", () => {
      const v = called("approval-whole");
      const r = row(v);
      const result = call(admin, approveSql(v));
      const p = permission(v);
      assert.equal(p.id, result.permission_id);
      assert.deepEqual(
        [
          p.approved_name,
          p.phone,
          p.city_id,
          p.address_text,
          p.gathered_by,
          p.approved_by,
          p.ended_at,
        ],
        [
          r.details.name,
          v.o.phone,
          "gp_johannesburg",
          r.details.address,
          visitor.id,
          admin.id,
          null,
        ]
      );
      assert.deepEqual(
        json(
          `select to_jsonb(array[i.identity_hmac,i.confirmed_name]) from private.posting_route_identities i where i.permission_id='${p.id}';`
        ),
        [fingerprintOf(v.id), "Synthetic Person"]
      );
      const end = row(v);
      assert.deepEqual(
        [end.state, end.permission_id, end.identity_hmac, end.confirmed_name],
        ["approved", p.id, null, null]
      );
      assert.ok(q(`select internal.posting_permission_key('${v.o.id}',null);`));
      assert.equal(q(`select internal.posting_basis('${v.o.id}');`), p.id);
      assert.equal(q(`select internal.current_verified_identity('${v.o.id}') is null;`), "t");
      no(admin, approveSql(v), CHANGED);
    });
    await check("no approval without both calls confirmed, the latest of each", () => {
      const v = visited("approval-both");
      no(admin, approveSql(v), CHANGED);
      view(v);
      no(admin, callSql(v, "video"), /posting_route_calls/);
      call(admin, callSql(v, "number"));
      no(admin, approveSql(v), /posting_route_calls/);
      call(admin, callSql(v, "video"));
      call(admin, callSql(v, "number", false));
      no(admin, approveSql(v), /posting_route_calls/);
      // Another number: the video call is made again, on that one.
      call(admin, callSql(v, "number"));
      no(admin, approveSql(v), /posting_route_calls/);
      call(admin, callSql(v, "video"));
      assert.ok(approve(v));
    });
    await check("two people: nobody who visited, or is close to a visitor, approves", () => {
      const v = called("approval-two");
      no(visitor, approveSql(v), /42501/);
      q(
        `insert into private.posting_route_case_people(case_id,staff_id,side) values('${v.id}','${visitor2.id}','gathering');`
      );
      // A phone number both once had makes them close.
      const old = "+27830008888";
      q(`set session_replication_role=replica;insert into private.verification_phone_proofs(owner_id,challenge_id,phone,verified_at,revoked_at)
      select x,gen_random_uuid(),'${old}',now()-interval '2 days',now()-interval '1 day' from unnest(array['${visitor2.id}','${admin2.id}']::uuid[]) x;`);
      assert.equal(
        q(`select internal.posting_route_related('${visitor2.id}','${admin2.id}');`),
        "t"
      );
      no(admin2, approveSql(v), STAFF);
      q(
        `set session_replication_role=replica;delete from private.verification_phone_proofs where phone='${old}';`
      );
      assert.ok(approve(v, admin2));
    });
    await check("no approval when the photos are gone", () => {
      // LIM-F-approve_posting_route_visit: 3 stored photos.
      const v = called("approval-gone");
      const gone = (id, sql) =>
        q(
          `set session_replication_role=replica;update private.evidence_artifacts set ${sql} where id='${id}';`
        );
      const digest = q(
        `select content_sha256 from private.evidence_artifacts where id='${v.photos[2]}';`
      );
      gone(v.photos[2], `content_sha256='${"0".repeat(64)}'`);
      no(admin, approveSql(v), /posting_route_photos/);
      gone(v.photos[2], `content_sha256='${digest}'`);
      q(`update private.posting_route_case_photos set owner_shown=false where case_id='${v.id}';`);
      no(admin, approveSql(v), /posting_route_photos/);
      assert.equal(permission(v), null);
    });
    await check("a first approval takes down what was on the site before it", () => {
      const v = called("approval-older-post");
      const id = livePost(v.o);
      q(`set session_replication_role=replica;update private.entitlements set source='retail_paid',package_id=null,slot_capacity=1,
        payment_id=gen_random_uuid(),payment_line_id=gen_random_uuid(),granted_by=null where owner_id='${v.o.id}';`);
      approve(v);
      assert.equal(status(id), "paused approval_changed");
    });
    await check("the same address in a town is approved once", () => {
      const [a, b] = [called("approval-address"), called("approval-address2")];
      q(`update private.posting_route_cases set details=details||'{"address":"7 Same Street, Shop 2"}' where id='${a.id}';
      update private.posting_route_cases set details=details||'{"address":"7  same street shop 2"}' where id='${b.id}';`);
      approve(a);
      no(admin, approveSql(b), /posting_route_same_address/);
      assert.equal(permission(b), null);
      assert.equal(row(b).state, "calling");
    });
    await check("the same person is approved once", () => {
      const [a, b] = [called("approval-person"), called("approval-person2")];
      q(
        `update private.posting_route_cases set identity_hmac='${fingerprintOf(a.id)}' where id='${b.id}';`
      );
      approve(a);
      no(admin, approveSql(b), NOT_CLEAR);
      assert.equal(permission(b), null);
    });
    await check("an account with something else running, or a payment open, waits", () => {
      const v = called("approval-clear");
      const pack = runningPackage("approval-clear-team");
      const own = `insert into private.entitlements(id,owner_id,source,granted_by,slot_capacity,max_photos,max_videos,starts_at,ends_at) values`;
      for (const [add, drop] of [
        [
          `set session_replication_role=replica;${own}('00000000-0000-4000-8000-00000000c1ea','${v.o.id}','free_credit','${admin.id}',1,10,1,now(),now()+interval '5 days');`,
          "set session_replication_role=replica;delete from private.entitlements where id='00000000-0000-4000-8000-00000000c1ea';",
        ],
        [
          `set session_replication_role=replica;${own}('00000000-0000-4000-8000-00000000c1ea','${admin2.id}','staff_grant','${admin.id}',2,10,1,now(),now()+interval '5 days');
        insert into private.entitlement_members(entitlement_id,member_id,added_by) values('00000000-0000-4000-8000-00000000c1ea','${v.o.id}','${admin2.id}');`,
          "set session_replication_role=replica;delete from private.entitlement_members where entitlement_id='00000000-0000-4000-8000-00000000c1ea';delete from private.entitlements where id='00000000-0000-4000-8000-00000000c1ea';",
        ],
        [
          `set session_replication_role=replica;insert into private.package_team_invites(package_id,member_id) values('${pack.id}','${v.o.id}');`,
          `set session_replication_role=replica;delete from private.package_team_invites where member_id='${v.o.id}';`,
        ],
        [
          `set session_replication_role=replica;insert into private.payments(owner_id,product_kind,plan_version_id,amount_cents,currency,snapshot,checkout_expires_at)
          values('${v.o.id}','plan',gen_random_uuid(),5000,'ZAR','{}',now()+interval '20 minutes');`,
          `set session_replication_role=replica;delete from private.payments where owner_id='${v.o.id}';`,
        ],
        [
          `set session_replication_role=replica;insert into private.customer_invoices(invoice_number,invoice_year,sequence_number,account_id,plan_version_id,slots,unit_price_cents,total_cents,description,due_on,issued_by,issue_reason,seller,request_id)
          values('VM-2027-999999',2027,999999,'${v.o.id}',gen_random_uuid(),1,5000,5000,'Synthetic slot',current_date+7,'${admin.id}','Synthetic invoice','{}',gen_random_uuid());`,
          `set session_replication_role=replica;delete from private.customer_invoices where account_id='${v.o.id}';`,
        ],
        [
          `update private.verification_localities set city_id='gp_pretoria' where owner_id='${v.o.id}';`,
          `update private.verification_localities set city_id='gp_johannesburg' where owner_id='${v.o.id}';`,
        ],
      ]) {
        q(add);
        no(admin, approveSql(v), NOT_CLEAR);
        q(drop);
      }
      // An invitation to a package that ended: nobody can accept it any more.
      q(`set session_replication_role=replica;insert into private.package_team_invites(package_id,member_id) values('${pack.id}','${v.o.id}');
        update private.entitlements set starts_at=starts_at-interval '60 days',ends_at=ends_at-interval '60 days' where package_id='${pack.id}';`);
      assert.ok(approve(v));
    });
    await check("the phone number, the second step, a ban and the route are checked again", () => {
      const v = called("approval-again");
      for (const [add, drop, message] of [
        [
          `update private.verification_phone_proofs set phone='+27830009999' where owner_id='${v.o.id}';`,
          `update private.verification_phone_proofs set phone='${v.o.phone}' where owner_id='${v.o.id}';`,
          NOT_CLEAR,
        ],
        [
          `update auth.mfa_factors set status='unverified' where user_id='${v.o.id}';`,
          `update auth.mfa_factors set status='verified' where user_id='${v.o.id}';`,
          /posting_route_second_step/,
        ],
        [
          "update private.posting_route_settings set mode='existing_only' where route='shop_visit';",
          "update private.posting_route_settings set mode='on' where route='shop_visit';",
          /posting_route_not_ready/,
        ],
        [
          `insert into private.banned_identities(identity_hmac,decision_id,category,banned_at,retain_until) values('${fingerprintOf(v.id)}',gen_random_uuid(),'fraud',now(),now()+interval '5 years');`,
          `delete from private.banned_identities where identity_hmac='${fingerprintOf(v.id)}';`,
          NOT_CLEAR,
        ],
      ]) {
        q(`set session_replication_role=replica;${add}`);
        no(admin, approveSql(v), message);
        q(`set session_replication_role=replica;${drop}`);
      }
      assert.ok(approve(v));
    });
    await check("a post returns without a new review only on the same basis", () => {
      const one = world.reviewedId("approval-basis", admin);
      const v = called("approval-basis-shop");
      const basis = approve(v);
      const other = randomUUID();
      const set = (id, value) =>
        q(
          `update private.frontend_post_approval_snapshots set basis=${value ? `'${value}'` : "null"} where post_id='${id}';`
        );
      // Approved on a posting route, now posting on an accepted ID review.
      const changed = livePost(one);
      set(changed, other);
      pause(changed);
      assert.notEqual(putBack(one, changed), "live");
      // A staff hold that is lifted: back only on the same basis.
      const governor = w.reviewer("approval-governor", "governor");
      const lifted = (person, value) => {
        const id = livePost(person);
        set(id, value);
        const hold = json(
          staff(
            governor,
            `select api.take_down_frontend_post('${id}',${revision(id)},'Synthetic reason for a hold');`
          )
        ).hold_id;
        call(
          admin2,
          `release_frontend_content_hold('${hold}',1,'Synthetic review found no problem')`
        );
        return status(id);
      };
      assert.match(lifted(one, null), /^live/);
      assert.equal(lifted(one, other), "paused staff_review_cleared");
      assert.equal(lifted(v.o, null), "paused staff_review_cleared");
      assert.match(lifted(v.o, basis), /^live/);
    });
    const { session, sessionAfter } = psqlSessions(database);
    const hold = (sql) => `begin;\n${sql}\nselect pg_sleep(2);\ncommit;`;
    const two = async (first, second) =>
      (await Promise.all([session(hold(first)), sessionAfter(700, second)])).map((r) => r.status);
    await check("at the same moment: a number blocked meanwhile stops the approval", async () => {
      const v = called("approval-race-phone");
      const result = await two(
        `select pg_advisory_xact_lock(hashtextextended('phone-release:${v.o.phone}',2702));
         set local session_replication_role=replica;
         insert into private.posting_route_blocks(kind,value,owner_id,blocked_at,retain_until) select 'phone','${v.o.phone}','${visitor2.id}',t,t+interval '5 years' from (select now() t) x;`,
        inside(admin, `select internal.${approveSql(v)};`)
      );
      assert.equal(result[0], 0);
      assert.notEqual(result[1], 0);
      assert.equal(permission(v), null);
    });
    await check("at the same moment: one approval of one visit", async () => {
      const v = called("approval-race");
      const sql = (by) => inside(by, `select internal.${approveSql(v)};`);
      const result = await two(sql(admin), sql(admin2));
      assert.equal(result[0], 0);
      assert.notEqual(result[1], 0);
      assert.equal(
        q(`select count(*) from private.posting_route_permissions where owner_id='${v.o.id}';`),
        "1"
      );
    });
    await check("at the same moment: accepting an invitation waits for the approval", async () => {
      const v = called("approval-race2");
      const pack = runningPackage("approval-race-team");
      q(
        `insert into private.package_team_invites(package_id,member_id) values('${pack.id}','${v.o.id}');`
      );
      // The owner of a shop is signed in with both steps.
      const accept = staff(
        v.o,
        `select api.manage_plan_member('${pack.entitlement}','accept',null);`
      );
      let waited = 0;
      const started = Date.now();
      const [first, second] = await Promise.all([
        session(hold(`select pg_advisory_xact_lock(hashtextextended('${v.o.id}',2408));`)),
        sessionAfter(700, accept).then((r) => {
          waited = Date.now() - started;
          return r;
        }),
      ]);
      assert.equal(first.status, 0);
      // It answers only after the first one is done, and then as it always did.
      assert.ok(waited > 1900, `waited ${waited} ${second.stdout}${second.stderr}`);
      assert.match(second.stdout + second.stderr, /ERROR|\{/);
    });
    q(CLOSE_SHOP_VISITS);
    await check("the rollback refuses once an approval is recorded", () =>
      fails(kit.rollbackSql, "55000", /records exist/)
    );
  }
);
