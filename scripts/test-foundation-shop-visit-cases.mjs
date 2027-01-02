#!/usr/bin/env node
// Behaviour checks for 20270102120000_shop_visit_cases.sql: the records of a
// shop visit, the one way a visit ends, what ordinary staff commands refuse, the
// calendar, bans, closing, erasing, exporting and cleaning up. No command creates
// a visit yet, so the checks write the records themselves. Both routes are off
// and stay off.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate.
//
//   node --import tsx scripts/test-foundation-shop-visit-cases.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import {
  checkBodiesPreflightAndApply,
  fingerprintOf,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20270102120000_shop_visit_cases.sql";
const LABEL = "shop visit cases";
const BODIES = {
  "internal.claim_evidence_case(uuid)": [
    "19bc119ca81fe40c94507b5050f4b034",
    "16c02132ab9c45802261f817bd3ded63",
  ],
  "internal.propose_decision(uuid,integer,text,jsonb)": [
    "14c5db672f2151a86ad769d3629df3ce",
    "a32160006d04318f81577dd631226410",
  ],
  "internal.approve_decision(uuid)": [
    "eeedd892b235596c972fcaa0b4d1e427",
    "b9560ff63ca89245d52566b9761e586a",
  ],
  "internal.close_account_evidence(uuid)": [
    "a9fbef0825c04103752b3a03de07a913",
    "14cddbd20dffb2fc4a2266709aafcdbf",
  ],
  "internal.erase_closed_account(uuid,text)": [
    "691c89da634c47d97de82ecd18bed619",
    "482129464aa920777e9d6c171cd84a8a",
  ],
  "internal.posting_route_ban_effect()": [
    "640f6811e60dbd804feb8ea7f69cde7b",
    "818d6a4c7b316e3ba4966031db5d2fd1",
  ],
  "internal.unavailable_viewing_hours(uuid,uuid,uuid,boolean)": [
    "e673c37cf0cc60101f3ee71dd26faac1",
    "12f2f09ad8f1600f97d81ff4f5851a62",
  ],
  "internal.claim_evidence_cleanup(integer)": [
    "cbf7f8505087f2807fae496d2d5c6b59",
    "aa8e155773df5696a407ec17f36f8baf",
  ],
  "internal.frontend_privacy_export_data(uuid)": [
    "d2788d0a0105a4454ed96bdd4f02a748",
    "9d15d6d44c95ab482f8d17a01139acdf",
  ],
  "internal.posting_route_retention_step(text,uuid,uuid)": [
    "5b87a84d7b23ea944388722e63e4d2cc",
    "6df82ee67e9e65ec651a9b945dd0dfbb",
  ],
  "internal.retention_posting_routes(integer)": [
    "608df4b35bc73ddafded910ddde68ea4",
    "ee93e2c477a409b7510d311ef5db962c",
  ],
};
const FRESH = [
  "internal.end_posting_route_case(uuid,text,text,uuid)",
  "internal.clear_posting_route_case(uuid)",
  "internal.posting_route_artifact_guard()",
];
const TABLES = [
  "cases",
  "case_people",
  "case_codes",
  "case_entries",
  "case_photos",
  "case_calls",
  "case_events",
].map((name) => `posting_route_${name}`);
const NOT_APPLIED = /^shop visit cases: update not applied; approvals: 0; open routes: 0$/;
const APPLIED = /^shop visit cases: already applied; approvals: 0; open routes: 0$/;

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "shop-visit-cases", title: "Shop visit cases" },
  async ({ database, check, kit, world, admin, admin2 }) => {
    const { q, json, fails, staff } = kit;
    /** The command fails with this message. */
    const refuses = (sql, message) => {
      const result = kit.run(sql);
      assert.notEqual(result.status, 0, "the command succeeded");
      assert.match(result.stderr, message);
    };
    const plain = () => {
      const o = world.user(`v-plain-${randomUUID().slice(0, 8)}`);
      return [
        Object.keys(json(`select internal.frontend_privacy_export_data('${o.id}')`)).filter(
          (n) => n !== "shop_visits"
        ),
        Object.keys(json("select internal.run_retention(1000)")).sort(),
        q(
          `select count(*) from unnest(internal.unavailable_viewing_hours('${o.id}',null,null,false))`
        ),
      ];
    };
    let before;
    await check("before the update: an ordinary account", () => {
      before = plain();
    });
    await checkBodiesPreflightAndApply(kit, database, check, {
      label: LABEL,
      bodies: BODIES,
      notApplied: NOT_APPLIED,
      applied: APPLIED,
      rows: 2,
    });
    await check(
      "after the update an ordinary account gets the same, and nothing is recorded",
      () => {
        assert.deepEqual(plain(), before);
        for (const t of TABLES) assert.equal(kit.count(`private.${t}`), 0, t);
      }
    );
    await check("the new tables and functions are closed", () => {
      for (const role of ["anon", "authenticated", "service_role"]) {
        for (const f of FRESH)
          assert.equal(q(`select has_function_privilege('${role}','${f}','execute');`), "f");
        for (const t of TABLES) fails(kit.asRole(role, `select 1 from private.${t};`), "42501");
      }
    });
    await check("a repeated run and the rollback refuse a later change", () => {
      for (const [damage, repair] of [
        [
          "alter table private.posting_route_cases add column extra text;",
          "alter table private.posting_route_cases drop column extra;",
        ],
        [
          "alter table private.evidence_artifacts disable trigger posting_route_artifact_guard;",
          "alter table private.evidence_artifacts enable trigger posting_route_artifact_guard;",
        ],
        [
          `grant execute on function ${FRESH[0]} to anon;`,
          `revoke execute on function ${FRESH[0]} from anon;`,
        ],
      ]) {
        q(damage);
        assert.match(kit.preflight()[0][1], /unexpected state/, damage);
        for (const sql of [kit.step.sql, kit.rollbackSql]) fails(sql, "55000");
        q(repair);
        assert.match(kit.preflight()[0][1], APPLIED, repair);
      }
    });
    const inviter = admin,
      visitor = world.staffUser("v-visitor", "moderator");
    const open = (label, extra = "") => {
      const o = world.user(label),
        id = randomUUID();
      q(`insert into private.evidence_cases(id,subject_id,kind) values('${id}','${o.id}','posting_route');
       insert into private.posting_route_cases(id,owner_id,invited_by,visitor_id,visit_at,state,details,details_frozen_at)
       values('${id}','${o.id}','${inviter.id}','${visitor.id}',date_trunc('hour',now())+interval '2 days','booked','{"name":"Synthetic Shop"}',now());
       insert into private.posting_route_case_events(case_id,event,actor_id) values('${id}','invited','${inviter.id}');${extra.replaceAll(":id", id).replaceAll(":owner", o.id)}`);
      return { o, id };
    };
    const photo = (c) => {
      const a = randomUUID();
      q(`insert into private.evidence_artifacts(id,case_id,owner_id,purpose,object_key,state,sha256) values('${a}','${c.id}','${c.o.id}','route_visit_photo','evidence/${c.id}/${a}','clean','${"a".repeat(64)}');
    insert into private.posting_route_case_photos(artifact_id,case_id,case_version,visitor_id,content_digest,mime,latitude,longitude) values('${a}','${c.id}',1,'${visitor.id}','${"b".repeat(64)}','image/jpeg',-26.1,28.1);`);
      return a;
    };
    const one = (s) => q(s).trim();
    const old = (id, t) =>
      q(
        `set session_replication_role=replica;update private.posting_route_cases set invited_at=now()-interval '${t}'-interval '1 day',expires_at=now()-interval '${t}',ended_at=case when ended_at is null then null else now()-interval '${t}' end where id='${id}';`
      );
    await check("photo purpose fits only a visit, both ways", () => {
      const c = open("v-purpose");
      photo(c);
      refuses(
        `insert into private.evidence_artifacts(case_id,owner_id,purpose,object_key) values('${c.id}','${c.o.id}','selfie','evidence/x1')`,
        /does not belong/
      );
      const k = randomUUID();
      q(`insert into private.evidence_cases(id,subject_id,kind) values('${k}','${c.o.id}','kyc')`);
      refuses(
        `insert into private.evidence_artifacts(case_id,owner_id,purpose,object_key) values('${k}','${c.o.id}','route_visit_photo','evidence/x2')`,
        /does not belong/
      );
    });
    await check("one open case per account; people differ", () => {
      const c = open("v-people");
      const k = randomUUID();
      refuses(
        `insert into private.evidence_cases(id,subject_id,kind) values('${k}','${c.o.id}','posting_route');insert into private.posting_route_cases(id,owner_id,invited_by) values('${k}','${c.o.id}','${inviter.id}')`,
        /owner_open_idx/
      );
      refuses(
        `update private.posting_route_cases set visitor_id=invited_by where id='${c.id}'`,
        /people_check/
      );
    });
    await check("calendar sees the visit", () => {
      const c = open("v-calendar");
      const t = one(
        `select visit_at=any(internal.unavailable_viewing_hours('${world.user("v-other").id}','${visitor.id}',null,false)) from private.posting_route_cases where id='${c.id}'`
      );
      if (
        one(
          `select extract(hour from visit_at at time zone 'Africa/Johannesburg') between 10 and 16 from private.posting_route_cases where id='${c.id}'`
        ) === "f"
      )
        q(
          `update private.posting_route_cases set visit_at=date_trunc('day',now() at time zone 'Africa/Johannesburg')at time zone 'Africa/Johannesburg'+interval '2 days 11 hours' where id='${c.id}'`
        );
      assert.equal(
        one(
          `select visit_at=any(internal.unavailable_viewing_hours('${world.user("v-other2").id}','${visitor.id}',null,false)) from private.posting_route_cases where id='${c.id}'`
        ),
        "t",
        t
      );
    });
    await check("ending clears code and entries, dates the photos, once", () => {
      const c = open("v-end");
      const a = photo(c);
      q(
        `with k as (insert into private.posting_route_case_codes(case_id,case_version,visitor_id,owner_session,digest,created_at,expires_at) values('${c.id}',1,'${visitor.id}',gen_random_uuid(),'${"c".repeat(64)}',now(),now()+interval '10 minutes') returning id) insert into private.posting_route_case_entries select '${c.id}','owner',1,k.id,gen_random_uuid(),'${fingerprintOf("v-end")}',now()+interval '10 minutes' from k`
      );
      assert.equal(
        one(
          `select internal.end_posting_route_case('${c.id}','refused','not_allowed','${inviter.id}')`
        ),
        "t"
      );
      assert.equal(
        one(`select internal.end_posting_route_case('${c.id}','approved','x',null)`),
        "f"
      );
      assert.equal(
        one(
          `select (select count(*) from private.posting_route_case_codes where case_id='${c.id}')+(select count(*) from private.posting_route_case_entries where case_id='${c.id}')`
        ),
        "0"
      );
      assert.equal(
        one(
          `select retain_until between now()+interval '29 days' and now()+interval '31 days' from private.evidence_artifacts where id='${a}'`
        ),
        "t"
      );
      assert.equal(one(`select status from private.evidence_cases where id='${c.id}'`), "closed");
    });
    await check("closing and erasing", () => {
      const c = open("v-close");
      q(`select internal.close_account_now('${c.o.id}','member','${c.o.id}')`);
      assert.equal(
        one(`select state||' '||end_code from private.posting_route_cases where id='${c.id}'`),
        "cancelled account_closed"
      );
      q(
        `set session_replication_role=replica;update private.account_erasures set closed_at=closed_at-interval '40 days',erase_after=erase_after-interval '40 days' where user_id='${c.o.id}';set session_replication_role=origin;select internal.erase_closed_account('${c.o.id}','staff')`
      );
      assert.equal(
        one(
          `select cleared_at is not null and details is null from private.posting_route_cases where id='${c.id}'`
        ),
        "t"
      );
    });
    await check("clean-up: runs out, clears, deletes, in its time", () => {
      const c = open("v-clean");
      photo(c);
      old(c.id, "1 hour");
      let x = json("select internal.run_retention(1000)").posting_routes;
      assert.equal(x.visit_ran_out, 1);
      assert.equal(x.failed, 0);
      old(c.id, "31 days");
      x = json("select internal.run_retention(1000)").posting_routes;
      assert.equal(x.visit_details, 1);
      assert.equal(x.failed, 0);
      assert.equal(
        one(
          `select count(*) from private.posting_route_case_photos where case_id='${c.id}' and latitude is not null`
        ),
        "0"
      );
      old(c.id, "13 months");
      x = json("select internal.run_retention(1000)").posting_routes;
      assert.equal(x.visit_history, 1);
      assert.equal(x.failed, 0);
      assert.equal(one(`select count(*) from private.posting_route_cases where id='${c.id}'`), "0");
    });
    await check("account closed 5 years ago: everything cleaned", () => {
      const c = open("v-five");
      photo(c);
      q(`select internal.close_account_now('${c.o.id}','member','${c.o.id}')`);
      q(
        `set session_replication_role=replica;update private.account_closures set closed_at=closed_at-interval '6 years',evidence_delete_after=evidence_delete_after-interval '6 years' where user_id='${c.o.id}';update private.evidence_artifacts set state='deleted',deleted_at=now() where owner_id='${c.o.id}'`
      );
      q("select internal.run_retention(1000)");
      assert.equal(one(`select count(*) from private.evidence_cases where id='${c.id}'`), "0");
    });
    await check("history is fixed outside the clean-up", () => {
      const c = open("v-hist");
      refuses(
        `delete from private.posting_route_case_events where case_id='${c.id}'`,
        /append-only/
      );
      refuses(
        `update private.posting_route_case_events set event='booked' where case_id='${c.id}'`,
        /append-only/
      );
    });
    await check("export and staff history", () => {
      const c = open("v-export");
      const e = json(`select internal.frontend_privacy_export_data('${c.o.id}')`);
      assert.match(JSON.stringify(e.shop_visits), /Synthetic Shop/);
      assert.equal(
        one(
          `select action from private.frontend_staff_nonpayment_audit_events where target_id='${c.o.id}' and id like 'route_visit:%'`
        ),
        "posting_route:visit_invited"
      );
    });
    const ban = (who) =>
      q(`set session_replication_role=replica;
    with c as (insert into private.evidence_cases(subject_id,kind,status) values('${who}','restriction','decided') returning id),
    d as (insert into private.decisions(case_id,action,payload,case_version,reviewed_snapshot,proposed_by,approved_by,approved_at,status,scope_kind)
      select id,'restrict_account','{}',1,'[]','${admin.id}','${admin2.id}',now(),'approved','report_ban' from c returning id)
    select id from d;`)
        .split("\n")
        .at(-1);
    const applyBan = (who) =>
      q(
        `insert into private.frontend_account_restrictions(decision_id,account_id,kind,reason,emergency,starts_at) values('${ban(who)}','${who}','ban','Synthetic restriction',false,now());`
      );
    await check("a ban ends the visit; only a matched ID is blocked", () => {
      const a = open(
          "v-ban1",
          `update private.posting_route_cases set identity_hmac='${fingerprintOf("v-ban1")}',confirmed_name='Synthetic Person' where id=':id';`
        ),
        b = open("v-ban2");
      q(
        `insert into private.posting_route_case_codes(case_id,case_version,visitor_id,owner_session,digest,expires_at) values('${b.id}',1,'${visitor.id}',gen_random_uuid(),'${"d".repeat(64)}',clock_timestamp()+interval '9 minutes');insert into private.posting_route_case_entries select '${b.id}','owner',1,id,gen_random_uuid(),'${fingerprintOf("v-ban2")}',now()+interval '9 minutes' from private.posting_route_case_codes where case_id='${b.id}'`
      );
      applyBan(a.o.id);
      applyBan(b.o.id);
      for (const c of [a, b])
        assert.equal(
          one(`select state||' '||end_code from private.posting_route_cases where id='${c.id}'`),
          "refused not_allowed"
        );
      assert.equal(
        one(
          `select count(*) from private.posting_route_blocks where owner_id='${a.o.id}' and kind='identity' and value='${fingerprintOf("v-ban1")}'`
        ),
        "1"
      );
      assert.equal(
        one(
          `select count(*) from private.posting_route_blocks where value='${fingerprintOf("v-ban2")}'`
        ),
        "0"
      );
    });
    await check("ordinary staff commands refuse a visit", () => {
      const c = open("v-refuse");
      const v = one(`select version from private.evidence_cases where id='${c.id}'`);
      refuses(
        staff(inviter, `select internal.claim_evidence_case('${c.id}');`).replace(
          "set role authenticated",
          "set role postgres"
        ),
        /PT409.*own steps/
      );
      refuses(
        staff(inviter, `select internal.propose_decision('${c.id}',${v},'approve','{}');`).replace(
          "set role authenticated",
          "set role postgres"
        ),
        /PT409.*own steps/
      );
    });
    await check("a legal hold keeps the details", () => {
      const c = open("v-hold");
      photo(c);
      old(c.id, "1 hour");
      q("select internal.run_retention(1000)");
      old(c.id, "31 days");
      q(
        `insert into private.legal_holds(subject_id,reason,placed_by) values('${c.o.id}','Synthetic legal hold','${inviter.id}')`
      );
      const x = json("select internal.run_retention(1000)").posting_routes;
      assert.equal(x.failed, 0);
      assert.equal(
        one(
          `select details is not null and cleared_at is null from private.posting_route_cases where id='${c.id}'`
        ),
        "t"
      );
    });
    await check("the rollback refuses once a visit is recorded", () => {
      fails(kit.rollbackSql, "55000", /records exist/);
    });
  }
);
