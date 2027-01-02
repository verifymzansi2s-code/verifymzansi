#!/usr/bin/env node
// Behaviour checks for 20270102090000_posting_route_stops.sql: one staff member
// stops an approval on a posting route and its posts are hidden at once; two
// restore it; an ID refused at its upload holds an approval; closing, erasing,
// exporting and cleaning up every posting route table; and the staff history.
// Accounts without an approval get exactly what they got before.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate. Both routes are off and stay off in every real database; they are opened
// here only, by replacing a table check in the throwaway database.
//
//   node --import tsx scripts/test-foundation-posting-route-stops.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { sqlLiteral } from "./lib/foundation-sql-checks.mjs";
import { REVIEWED_IDENTITY_SQL } from "./lib/foundation-sql-lint.mjs";
import {
  checkBodiesPreflightAndApply,
  fingerprintOf,
  psqlSessions,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20270102090000_posting_route_stops.sql";
const LABEL = "posting route stops";
const BODIES = {
  "internal.posting_route_permission_guard()": [
    "e938fc7203fa361d289505b977a2f03e",
    "d5276625071e59269d11098f087cc28a",
  ],
  "internal.posting_route_ban_effect()": [
    "8bb033bfdf824ce4a306f77203b347eb",
    "640f6811e60dbd804feb8ea7f69cde7b",
  ],
  "internal.assert_posting_route_staff(uuid,uuid,text)": [
    "87dfd121f77b6f13f624519b2cdec11a",
    "13f4c6f1584db8630bf9342f38746aaf",
  ],
  "internal.propose_posting_route_block_release(uuid,text)": [
    "2671df9edae9034cd464543576afa27a",
    "2a562c3f75996197d67174f1d91dc303",
  ],
  "internal.review_posting_route_block_release(uuid,timestamp with time zone,boolean)": [
    "6f613a6ea35d949e49c6fffe5a0723ae",
    "cd103d4e1d5613b086fb40a95a203897",
  ],
  "internal.record_posting_route_staff_answer(uuid,boolean)": [
    "6ddfa0b15816e767ea406f08e946cf54",
    "abafbcdd96261fc09edf1cc45ee052e1",
  ],
  "internal.finish_posting_route_lift(uuid)": [
    "041a0f13302984509b9e8a169323490b",
    "ae8071e26b64b42fc7c54fdd2f14672a",
  ],
  "internal.assess_identity_upload(uuid,text,text,text)": [
    "adb182d0629314c7fe7e08e98d2383f2",
    "e2f8a7804f2ee719cafa82ab41913edf",
  ],
  "internal.release_frontend_content_hold(uuid,integer,text)": [
    "099c9915eee1b29047add1d253953ef2",
    "3429fe16a0e6803c7c0569d4d16150fc",
  ],
  "internal.close_account_evidence(uuid)": [
    "1b447b3fe8805138814c3cdb0ceb6daa",
    "a9fbef0825c04103752b3a03de07a913",
  ],
  "internal.retention_staff_records(integer)": [
    "496ec58ab0c97bea017cbbf66a583575",
    "a2be9a96c8b4e9185b57d3f685912c73",
  ],
  "internal.run_retention(integer)": [
    "dec83be8e04e5283c9c73c50afd88d2a",
    "d723bf1af2c45713feba924693ac28df",
  ],
  "internal.frontend_privacy_export_data(uuid)": [
    "d4de40977f9756e0befdd066e42b448a",
    "d2788d0a0105a4454ed96bdd4f02a748",
  ],
};
const FRESH = [
  "internal.identity_upload_assessment(uuid,text,text,text,timestamp with time zone)",
  "internal.posting_route_reason(text)",
  "internal.assert_posting_route_block_staff(uuid,uuid)",
  "internal.lift_frontend_content_hold(uuid,uuid,text)",
  "internal.posting_route_stop_guard()",
  "internal.stop_posting_route(uuid,text)",
  "internal.propose_posting_route_restore(uuid,text)",
  "internal.review_posting_route_restore(uuid,timestamp with time zone,boolean)",
  "internal.end_posting_route(uuid,text)",
  "internal.posting_route_kept(uuid)",
  "internal.posting_route_proposal_event_guard()",
  "internal.posting_route_retention_step(text,uuid,uuid)",
  "internal.retention_posting_routes(integer)",
];
const TABLES = ["posting_route_stops", "posting_route_stop_holds", "posting_route_proposal_events"];
const ALL_TABLES = [
  ...TABLES,
  "posting_route_permission_events",
  "posting_route_permissions",
  "posting_route_identities",
  "posting_route_id_holds",
  "posting_route_staff_answers",
  "posting_route_blocks",
];
const NOT_APPLIED = /^posting route stops: update not applied; approvals: 0; open routes: 0$/;
const APPLIED = /^posting route stops: already applied; approvals: 0; open routes: 0$/;
const NOT_CLEAR = /posting_route_not_clear/;
const NOT_ALLOWED = /posting_route_staff_not_allowed/;
const CHANGED = /posting_route_stop_changed/;
const REASON = "Synthetic staff reason";

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "route-stops", title: "Posting route stops" },
  async ({ database, check, kit, world, admin, admin2 }) => {
    const { q, json, fails, member, staff, service, run } = kit;
    q(REVIEWED_IDENTITY_SQL);
    for (const [person, by, label] of [
      [admin, admin2, "route-stops-admin"],
      [admin2, admin, "route-stops-admin2"],
    ])
      q(`set session_replication_role=replica;
        delete from private.accepted_identity_facts where owner_id='${person.id}';
        delete from private.verification_phone_proofs where owner_id='${person.id}';
        delete from private.verification_localities where owner_id='${person.id}';
        set session_replication_role=origin;
        select vmtest.reviewed('${person.id}','${by.id}','${fingerprintOf(label)}');`);
    q(`create function vmtest.live_post(p_owner uuid,p_staff uuid) returns uuid language plpgsql as $$
      declare pid uuid:=vmtest.post(p_owner,'business','business'); cover uuid:=gen_random_uuid(); slot uuid:=gen_random_uuid(); begin
        perform set_config('session_replication_role','replica',true);
        insert into private.media_objects(id,owner_id,kind,object_key,declared_bytes,size_bytes,sha256,mime,width,height,state)
          values(cover,p_owner,'image','media/'||cover,1024,1024,encode(sha256(convert_to(cover::text,'UTF8')),'hex'),'image/jpeg',800,600,'ready');
        insert into private.post_media(post_id,object_id,purpose,position) values(pid,cover,'cover',0);
        update private.business_details set business_type='standalone_shop' where post_id=pid;
        insert into private.entitlements(id,owner_id,source,granted_by,slot_capacity,max_photos,max_videos,starts_at,ends_at)
          values(slot,p_owner,'staff_grant',p_staff,1,10,1,now()-interval '1 day',now()+interval '20 days');
        insert into private.post_activations(post_id,entitlement_id,owner_id) values(pid,slot,p_owner);
        update private.posts set status='live',published_at=now(),submitted_at=now(),visible_until=now()+interval '20 days' where id=pid;
        insert into private.frontend_post_approval_snapshots(post_id,digest,approved_at)
          values(pid,internal.frontend_post_approval_digest(pid),now());
        perform set_config('session_replication_role','origin',true);
        perform internal.write_post_projection(pid);
        return pid;
      end$$;`);
    /** Staff with a full accepted ID review of their own. */
    const reviewer = (label, role) => {
      const person = world.staffUser(label, role);
      q(`select vmtest.reviewed('${person.id}','${admin.id}','${fingerprintOf(label)}');`);
      return person;
    };
    const visitor = reviewer("stops-visitor", "moderator");
    const governor = reviewer("stops-governor", "governor");
    /** An internal command as this staff member: later steps give it a door. */
    const inside = (person, sql) =>
      staff(person, sql).replace("set role authenticated;", "set role postgres;");

    let phones = 0;
    const nextPhone = () => `+2784${String(++phones).padStart(7, "0")}`;
    const withoutId = (label) => {
      const person = { ...world.user(label), phone: nextPhone() };
      q(`set session_replication_role=replica;
        insert into private.verification_phone_proofs(owner_id,challenge_id,phone) values('${person.id}',gen_random_uuid(),'${person.phone}');
        insert into private.verification_localities(owner_id,province_id,city_id) values('${person.id}','gp','gp_johannesburg');`);
      return person;
    };
    const outcome = (sql) => {
      const result = run(sql);
      if (result.status === 0)
        return result.stdout
          .trim()
          .split("\n")
          .at(-1)
          .replace(/"[0-9a-f]{8}-[0-9a-f-]{27}"/g, '"id"')
          .replace(/"\d{4}-\d\d-\d\d[T ][^"]+"/g, '"time"');
      const error = /ERROR:\s+([0-9A-Z]{5}): (.*)/.exec(result.stderr);
      return `${error[1]} ${error[2].trim()}`;
    };
    const hex = (n) => n.toString(16).padStart(64, "0");
    let documents = 5000;
    const assess = (person, print) =>
      json(
        service(
          `select api.assess_identity_upload('${person.id}','${print}','${hex(++documents)}','${hex(++documents)}');`
        )
      );
    const livePost = (person) => q(`select vmtest.live_post('${person.id}','${admin.id}');`);
    const post = (id) =>
      q(`select status||' '||coalesce(status_reason,'-') from private.posts where id='${id}';`);
    const shown = (id) =>
      q(`select exists(select 1 from private.public_eligible_posts where id='${id}')
        and exists(select 1 from private.browse_eligible_posts where id='${id}')
        and exists(select 1 from private.post_search_documents where post_id='${id}' and is_visible);`);
    const revision = (id) => q(`select revision from private.posts where id='${id}';`);
    const actionSql = (owner, id, action) =>
      (owner.secondStep ? staff : member)(
        owner,
        `select api.execute_my_frontend_post_action('${randomUUID()}','${id}',${revision(id)},'${action}','business','business');`
      );
    const takeDown = (id) =>
      json(
        staff(
          governor,
          `select api.take_down_frontend_post('${id}',${revision(id)},'${REASON} for a hold');`
        )
      ).hold_id;
    // No API role may run it: it is reached through a decided appeal.
    const releaseSql = (hold, who = admin2) =>
      inside(
        who,
        `select internal.release_frontend_content_hold('${hold}',1,'Synthetic review found no problem');`
      );
    const exported = (person) =>
      json(`select internal.frontend_privacy_export_data('${person.id}');`);
    const retention = () => json(service("select api.run_retention(1000);"));
    const closeAccount = (person) =>
      q(`select internal.close_account_now('${person.id}','member','${person.id}');`);

    /** Everything this update could touch, for accounts without an approval. */
    const everyone = (when) => {
      const one = world.reviewedId(`stops-one-${when}`, admin);
      const live = livePost(one);
      const other = livePost(one);
      const before = shown(live);
      const hold = takeDown(live);
      const hidden = [post(live), shown(live), outcome(actionSql(one, live, "reactivate"))];
      const released = outcome(releaseSql(hold));
      q(`update private.posts set status='paused',revision=revision+1 where id='${other}';`);
      const plain = withoutId(`stops-plain-${when}`);
      const refused = assess(plain, one.fingerprint);
      const clear = assess(plain, fingerprintOf(`nobody-${when}`));
      const datasets = Object.keys(exported(one)).filter((n) => n !== "posting_route_approvals");
      closeAccount(plain);
      return [
        before,
        hidden,
        released,
        post(live),
        shown(live),
        refused,
        clear,
        outcome(actionSql(one, other, "reactivate")),
        datasets,
        q(`select count(*) from private.account_closures where user_id='${plain.id}';`),
        Object.keys(retention())
          .filter((n) => n !== "posting_routes")
          .sort(),
      ];
    };

    let before;
    await check("before the update: what accounts without an approval get", () => {
      before = everyone("before");
      assert.equal(before[0], "t");
      assert.equal(before[1][1], "f");
      assert.match(before[2], /"restored": *true/);
      assert.equal(before[4], "t");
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
      for (const table of ALL_TABLES) assert.equal(kit.count(`private.${table}`), 0, table);
    });
    await check("the new tables and functions are closed", () => {
      for (const role of ["anon", "authenticated", "service_role"]) {
        for (const signature of FRESH)
          assert.equal(
            q(`select has_function_privilege('${role}','${signature}','execute');`),
            "f"
          );
        for (const table of TABLES)
          fails(kit.asRole(role, `select 1 from private.${table};`), "42501");
      }
    });
    await check("a repeated run and the rollback refuse any later change", () => {
      const view = q(
        "select pg_get_viewdef('private.frontend_staff_nonpayment_audit_events'::regclass);"
      );
      const parts = [
        [
          "alter table private.posting_route_stops add column extra text;",
          "alter table private.posting_route_stops drop column extra;",
        ],
        [
          "alter table private.posting_route_stops disable trigger posting_route_stop_guard;",
          "alter table private.posting_route_stops enable trigger posting_route_stop_guard;",
        ],
        [
          "alter function internal.assess_identity_upload(uuid,text,text,text) stable;",
          "alter function internal.assess_identity_upload(uuid,text,text,text) volatile;",
        ],
        [
          "create or replace view private.frontend_staff_nonpayment_audit_events with (security_invoker=true) as select null::text id,null::timestamptz occurred_at,null::uuid actor_id,null::uuid target_id,null::text target_type,null::text as action,null::text reason;",
          `create or replace view private.frontend_staff_nonpayment_audit_events with (security_invoker=true) as ${view}`,
        ],
        [
          `grant execute on function ${FRESH[0]} to anon;`,
          `revoke execute on function ${FRESH[0]} from anon;`,
        ],
        [
          "alter table private.posting_route_settings drop constraint posting_route_settings_mode_check;",
          "alter table private.posting_route_settings add constraint posting_route_settings_mode_check check (mode = 'off');",
        ],
      ];
      for (const [damage, repair] of parts) {
        q(damage);
        assert.match(kit.preflight()[0][1], /unexpected state/, damage);
        for (const sql of [kit.step.sql, kit.rollbackSql]) fails(sql, "55000");
        q(repair);
        assert.match(kit.preflight()[0][1], APPLIED, repair);
      }
    });
    await check("the rollback refuses while a later function reads the new column", () => {
      q(`create function internal.later_reader() returns bigint language plpgsql as $$ begin
        return (select count(*) from private.posting_route_permissions where details_cleared_at is null); end $$;`);
      fails(kit.rollbackSql, "55000", /later_reader/);
      q("drop function internal.later_reader();");
    });
    await check("while both routes are off a refused ID records nothing", () => {
      const one = world.reviewedId("stops-off", admin);
      const plain = withoutId("stops-off-plain");
      assert.equal(assess(plain, one.fingerprint).blocked, true);
      assert.equal(kit.count("private.posting_route_id_holds"), 0);
    });

    // ------------------------------------------- a route opened in this test
    q(`alter table private.posting_route_settings drop constraint posting_route_settings_mode_check;
      alter table private.posting_route_settings add constraint posting_route_settings_mode_check
        check (mode in ('off','existing_only','on'));
      insert into private.posting_route_settings(route,mode) values('shop_visit','on'),('company','on')
        on conflict(route) do update set mode='on';`);
    const answer = (who, person) =>
      q(inside(who, `select internal.record_posting_route_staff_answer('${person.id}',true);`));
    const ready = (label) => {
      const person = withoutId(`stops-${label}-${phones}`);
      q(
        `insert into auth.mfa_factors(user_id,factor_type,status) values('${person.id}','totp','verified');
        update auth.sessions set aal='aal2' where user_id='${person.id}';`
      );
      person.secondStep = true;
      for (const one of [visitor, admin, admin2, governor]) answer(one, person);
      return person;
    };
    const approve = (person) => {
      person.permission =
        q(`insert into private.posting_route_permissions(owner_id,route,approved_name,phone,city_id,address_text,gathered_by,approved_by,expires_at)
        values('${person.id}','shop_visit','Synthetic Corner Store','${person.phone}','gp_johannesburg',
          ${sqlLiteral(`${++phones} Example Street`)},'${visitor.id}','${admin.id}',now()+interval '12 months') returning id;`);
      person.print = fingerprintOf(`${person.id}-${person.permission}`);
      q(`insert into private.posting_route_identities(permission_id,owner_id,identity_hmac,confirmed_name)
        values('${person.permission}','${person.id}','${person.print}','Synthetic Person');
        insert into private.posting_route_permission_events(permission_id,event,actor_id) values('${person.permission}','granted','${admin.id}');`);
      return person;
    };
    const shop = (label = "shop") => approve(ready(label));
    const key = (person) =>
      q(`select coalesce(internal.posting_permission_key('${person.id}',null),'none');`);
    const running = (person) => assert.notEqual(key(person), "none");
    const held = (person) => assert.equal(key(person), "none");
    const stopSql = (who, person, reason = "Synthetic reason of a stop") =>
      inside(
        who,
        `select internal.stop_posting_route('${person.permission}',${sqlLiteral(reason)});`
      );
    const stop = (person, who = visitor) => json(stopSql(who, person));
    const proposeSql = (who, id, reason = REASON) =>
      inside(who, `select internal.propose_posting_route_restore('${id}',${sqlLiteral(reason)});`);
    const reviewSql = (who, id, at, yes = true) =>
      inside(who, `select internal.review_posting_route_restore('${id}','${at}',${yes});`);
    const restore = (id, first = admin, second = admin2) =>
      json(reviewSql(second, id, json(proposeSql(first, id)).proposed_at));
    const holdsOf = (id) =>
      q(
        `select coalesce(string_agg(h.hold_id::text,','),'') from private.posting_route_stop_holds h where h.stop_id='${id}';`
      )
        .split(",")
        .filter(Boolean);
    /** An accepted ID review of this account. */
    const accept = (person, print = person.print) =>
      q(`set session_replication_role=replica;
        delete from private.verification_phone_proofs where owner_id='${person.id}';
        delete from private.verification_localities where owner_id='${person.id}';
        select vmtest.reviewed('${person.id}','${admin.id}','${print}');`);

    // ---------------------------------------------------------------- stops
    await check("one staff member stops an approval; every post is hidden at once", () => {
      const person = shop("stop");
      const [first, second, paused, sold] = [1, 2, 3, 4].map(() => livePost(person));
      q(`update private.posts set status='paused',revision=revision+1 where id='${paused}';
        update private.posts set status='expired',revision=revision+1 where id='${sold}';`);
      running(person);
      assert.equal(shown(first), "t");
      fails(stopSql(world.reviewedId("stops-member", admin), person), "42501");
      fails(stopSql(visitor, person, "abcd"), "22023");
      // Staff whose own ID review is no longer current stop nothing.
      const lapsed = reviewer("stops-lapsed", "moderator");
      q(
        `set session_replication_role=replica; update private.accepted_identity_facts set revoked_at=now() where owner_id='${lapsed.id}';`
      );
      fails(stopSql(lapsed, person), "42501", NOT_ALLOWED);
      fails(stopSql(visitor, person, "Hidden\u200bcharacter reason"), "22023");
      fails(stopSql(visitor, { permission: randomUUID() }), "PT409", CHANGED);
      const other = livePost(shop("stop-other"));
      const done = stop(person);
      assert.deepEqual([done.status, done.posts_hidden], ["stopped", 3]);
      held(person);
      for (const id of [first, second, paused]) {
        assert.equal(post(id), "paused staff_hidden");
        assert.equal(shown(id), "f");
      }
      assert.equal(shown(other), "t");
      assert.equal(holdsOf(done.stop_id).length, 3);
      fails(stopSql(admin, person), "PT409", CHANGED);
      // The member is told, and reads no reason of staff.
      assert.equal(
        kit.count(
          `private.notifications where account_id='${person.id}' and kind='content_hidden'`
        ),
        3
      );
      assert.equal(
        kit.count(
          `private.frontend_appealable_actions where account_id='${person.id}' and reason like 'We are checking%'`
        ),
        3
      );
      // Nothing the member does brings a post back.
      for (const action of ["reactivate", "resubmit"])
        fails(actionSql(person, first, action), "PT423", /staff_visibility_hold/);
      for (const action of ["deactivate", "mark_sold", "delete"])
        fails(actionSql(person, second, action), "PT423", /staff_visibility_hold/);
      assert.equal(shown(second), "f");
      // A post that had ended needs a new review.
      assert.equal(
        kit.count(`private.frontend_post_approval_snapshots where post_id='${sold}'`),
        0
      );
      assert.equal(
        kit.count(`private.frontend_post_approval_snapshots where post_id='${first}'`),
        1
      );
    });
    await check(
      "a stopped post stays hidden after an accepted ID, until two people restore",
      () => {
        const person = shop("later-id");
        const id = livePost(person);
        const ended = livePost(person);
        q(`update private.posts set status='expired',revision=revision+1 where id='${ended}';`);
        const { stop_id: stopId } = stop(person);
        const [hold] = holdsOf(stopId);
        accept(person);
        running(person);
        assert.equal(shown(id), "f");
        for (const action of ["reactivate", "resubmit"])
          fails(actionSql(person, id, action), "PT423");
        // No single staff member releases it, also not through an appeal.
        fails(releaseSql(hold), "PT409", /posting_route_stop_open/);
        q(`insert into private.frontend_appeals(action_id,appellant_id,kind,reason)
        values('${hold}','${person.id}','content_hidden','A synthetic appeal reason of the member');`);
        const appeal = q(`select id from private.frontend_appeals where action_id='${hold}';`);
        const overturn = `select api.resolve_frontend_appeal('${appeal}','overturned','A synthetic appeal decision',1,null);`;
        fails(staff(admin2, overturn), "PT409", /posting_route_stop_open/);
        fails(
          `update private.posting_route_permissions set stopped_at=null,stop_reason=null where id='${person.permission}';`,
          "23514",
          /not undone/
        );
        assert.equal(post(id), "paused staff_hidden");
        const back = restore(stopId);
        assert.deepEqual([back.status, back.posts_released, back.posts_shown], ["restored", 1, 1]);
        assert.equal(shown(id), "t");
        assert.equal(post(ended), "expired -");
      }
    );
    await check("two different, independent staff members restore an approval", () => {
      const person = shop("restore");
      const live = livePost(person);
      const paused = livePost(person);
      const twice = livePost(person);
      q(`update private.posts set status='paused',revision=revision+1 where id='${paused}';`);
      const ordinary = takeDown(twice);
      const { stop_id: id } = stop(person, governor);
      fails(proposeSql(visitor, id), "42501", /capability not granted/);
      const stranger = reviewer("stops-stranger", "admin");
      fails(proposeSql(stranger, id), "42501", NOT_ALLOWED); // no answer
      fails(proposeSql(admin, id, "abcd"), "22023");
      let at = json(proposeSql(admin, id)).proposed_at;
      fails(proposeSql(admin2, id), "PT409", CHANGED); // one is waiting
      fails(reviewSql(admin, id, at), "42501", NOT_ALLOWED);
      fails(reviewSql(admin2, id, "2026-01-01"), "PT409", CHANGED);
      fails(
        inside(admin2, `select internal.review_posting_route_restore('${id}','${at}',null);`),
        "22023"
      );
      // One person behind two staff accounts.
      const double = reviewer("stops-double", "admin");
      world.pastIdentity(double, admin, fingerprintOf("route-stops-admin"));
      answer(double, person);
      fails(reviewSql(double, id, at), "42501", NOT_ALLOWED);
      assert.equal(json(reviewSql(admin2, id, at, false)).status, "rejected");
      held(person);
      at = json(proposeSql(governor, id)).proposed_at;
      // The first one may no longer do this.
      q(
        `begin; update private.staff_roles set revoked_at=now(),revoked_by='${admin.id}' where user_id='${governor.id}'; commit;`
      );
      fails(reviewSql(admin2, id, at), "42501", NOT_ALLOWED);
      q(
        `set session_replication_role=replica; update private.staff_roles set revoked_at=null,revoked_by=null where user_id='${governor.id}';`
      );
      // A proposal older than 7 days is void, and may be replaced.
      q(
        `update private.posting_route_stops set restore_proposed_at=restore_proposed_at-interval '8 days' where id='${id}';`
      );
      const old = q(
        `select to_json(restore_proposed_at)#>>'{}' from private.posting_route_stops where id='${id}';`
      );
      fails(reviewSql(admin2, id, old), "PT409", CHANGED);
      const back = restore(id, governor, admin2);
      assert.deepEqual([back.posts_released, back.posts_shown], [3, 1]);
      running(person);
      assert.equal(shown(live), "t");
      assert.equal(post(paused), "paused -");
      // Another staff member's own hold still stands.
      assert.equal(shown(twice), "f");
      fails(actionSql(person, twice, "reactivate"), "PT423", /staff_visibility_hold/);
      q(releaseSql(ordinary));
      fails(reviewSql(admin2, id, back.proposed_at ?? old), "PT409", CHANGED);
      fails(proposeSql(admin, id), "PT409", CHANGED);
      assert.equal(
        q(
          `select string_agg(event,',' order by created_at,event='granted' desc) from private.posting_route_permission_events where permission_id='${person.permission}';`
        ),
        "granted,stopped,restored"
      );
      // It may be stopped again, and that is a new stop.
      assert.notEqual(stop(person).stop_id, id);
      held(person);
    });
    await check("an answer waits for what is being decided about the account", async () => {
      const { session } = psqlSessions(database);
      const person = shop("answer-waits");
      const { stop_id: id } = stop(person);
      const at = json(proposeSql(admin, id)).proposed_at;
      const deciding = session(
        `begin; select pg_advisory_xact_lock(hashtextextended('${person.id}',2408)); select pg_sleep(3); commit; select clock_timestamp();`
      );
      await new Promise((done) => setTimeout(done, 1200));
      q(inside(admin, `select internal.record_posting_route_staff_answer('${person.id}',false);`));
      const decided = (await deciding).stdout.trim().split("\n").at(-1);
      assert.equal(
        q(
          `select max(answered_at)>'${decided}'::timestamptz-interval '1 second' from private.posting_route_staff_answers where staff_id='${admin.id}' and owner_id='${person.id}';`
        ),
        "t"
      );
      fails(reviewSql(admin2, id, at), "42501", NOT_ALLOWED);
    });
    await check("a stop hides every post, also one whose revision cannot rise", () => {
      const person = shop("last-revision");
      const posts = [livePost(person), livePost(person)];
      q(
        `set session_replication_role=replica; update private.posts set revision=2147483647 where id='${posts[0]}';`
      );
      const stopped = stop(person);
      assert.equal(stopped.posts_hidden, 2);
      for (const id of posts) assert.equal(shown(id), "f");
      // Restored, it stays paused but no longer says staff hid it.
      assert.equal(restore(stopped.stop_id).posts_shown, 1);
      assert.equal(post(posts[0]), "paused staff_review_cleared");
      assert.equal(shown(posts[1]), "t");
      // LIM-F-posting_route_reason: 5 to 500 characters, as the tables count them.
      // Three characters here count as six in a browser.
      const other = shop("length");
      for (const reason of ["\u{1F600}\u{1F600}\u{1F600}", "abcd", "a".repeat(501)])
        fails(stopSql(visitor, other, reason), "22023");
      assert.equal(json(stopSql(visitor, other, "a".repeat(500))).status, "stopped");
    });
    await check("the record of a stop is not changed or deleted", () => {
      const person = shop("record");
      const { stop_id: id } = stop(person);
      for (const change of [
        "reason='Another reason here'",
        `stopped_by='${admin2.id}'`,
        "stopped_at=now()",
        `restored_by='${admin.id}',restored_at=now(),restore_proposed_by='${admin2.id}',restore_proposed_at=now(),restore_reason='In one go'`,
      ])
        fails(
          `update private.posting_route_stops set ${change} where id='${id}';`,
          "23514",
          /not changed/
        );
      fails(`delete from private.posting_route_stops where id='${id}';`, "23514");
      fails("truncate private.posting_route_stops cascade;", "23514");
      restore(id);
      fails(
        `update private.posting_route_stops set restored_at=null,restored_by=null where id='${id}';`,
        "23514"
      );
    });
    await check("after the approval ended only the posts are released", () => {
      const person = shop("ended");
      const id = livePost(person);
      const { stop_id: stopId } = stop(person);
      q(`select internal.end_posting_route('${person.id}','Synthetic end');`);
      fails(stopSql(admin, person), "PT409", CHANGED);
      const back = restore(stopId);
      assert.deepEqual([back.posts_released, back.posts_shown], [1, 0]);
      held(person);
      assert.equal(post(id), "paused staff_review_cleared");
      assert.equal(
        q(
          `select stopped_at is not null and ended_at is not null from private.posting_route_permissions where id='${person.permission}';`
        ),
        "t"
      );
    });
    await check("two restores at the same moment: one decides", async () => {
      const { session } = psqlSessions(database);
      const person = shop("race");
      const id = livePost(person);
      const { stop_id: stopId } = stop(person);
      const at = json(proposeSql(admin, stopId)).proposed_at;
      // Both wait for the account before either decides.
      const gate = session(
        `begin; select pg_advisory_xact_lock(hashtextextended('${person.id}',2408)); select pg_sleep(4); commit;`
      );
      await new Promise((done) => setTimeout(done, 1000));
      const reviews = [admin2, governor].map((who) => session(reviewSql(who, stopId, at)));
      await new Promise((done) => setTimeout(done, 1500));
      assert.equal(
        q("select count(*) from pg_locks where locktype='advisory' and not granted;"),
        "2"
      );
      const results = await Promise.all(reviews);
      await gate;
      assert.equal(results.filter((r) => r.status === 0).length, 1);
      assert.match(results.find((r) => r.status !== 0).stderr, CHANGED);
      assert.equal(shown(id), "t");
      assert.equal(
        kit.count(
          `private.posting_route_permission_events where permission_id='${person.permission}' and event='restored'`
        ),
        1
      );
    });

    // ------------------------------------------- an ID refused at its upload
    const clearSql = (who, person) =>
      inside(who, `select internal.clear_posting_route_id_holds('${person.id}','${REASON}');`);
    await check("an ID refused at its upload holds an approval until staff clear it", () => {
      const taken = world.reviewedId("stops-taken", admin);
      const person = shop("upload");
      running(person);
      assert.equal(assess(person, person.print).blocked, false);
      running(person);
      assert.deepEqual(assess(person, taken.fingerprint), { blocked: true, risk_score: 75 });
      held(person);
      assess(person, taken.fingerprint);
      assert.equal(
        kit.count(
          `private.posting_route_id_holds where owner_id='${person.id}' and source='upload'`
        ),
        1
      );
      // The note is as old as the last refusal.
      q(
        `update private.posting_route_id_holds set held_at=held_at-interval '11 months' where owner_id='${person.id}';`
      );
      assess(person, taken.fingerprint);
      assert.equal(
        kit.count(
          `private.posting_route_id_holds where owner_id='${person.id}' and held_at>now()-interval '1 hour'`
        ),
        1
      );
      q(clearSql(admin, person));
      running(person);
      // Once more: another person than the one confirmed.
      assert.equal(assess(person, fingerprintOf("somebody else")).blocked, true);
      held(person);
      q(clearSql(admin, person));
      running(person);
      // Before an approval, while a route is open.
      const early = ready("upload-early");
      assert.equal(assess(early, taken.fingerprint).blocked, true);
      assert.throws(() => approve(early), NOT_CLEAR);
      q(clearSql(admin, early));
      running(approve(early));
      // Nothing for a member with an accepted ID review.
      const reviewed = world.reviewedId("stops-reviewed", admin);
      assert.equal(assess(reviewed, taken.fingerprint).blocked, true);
      assert.equal(kit.count(`private.posting_route_id_holds where owner_id='${reviewed.id}'`), 0);
    });

    await check("two refused uploads at the same moment leave one note", async () => {
      const { session } = psqlSessions(database);
      const taken = world.reviewedId("stops-two-uploads", admin);
      const person = shop("two-uploads");
      const upload = () =>
        session(
          `begin; ${service(
            `select api.assess_identity_upload('${person.id}','${taken.fingerprint}','${hex(++documents)}','${hex(++documents)}');`
          )} select pg_sleep(1.5); commit;`
        );
      const results = await Promise.all([upload(), upload()]);
      for (const result of results) assert.equal(result.status, 0, result.stderr);
      assert.equal(kit.count(`private.posting_route_id_holds where owner_id='${person.id}'`), 1);
    });

    await check("no note when the ID is accepted while the refused upload waits", async () => {
      const { session } = psqlSessions(database);
      const taken = world.reviewedId("stops-accept-race", admin);
      const person = withoutId("stops-accepted-meanwhile");
      const accepting =
        session(`begin; select pg_advisory_xact_lock(hashtextextended('${person.id}',2408)); set local session_replication_role=replica;
        insert into private.accepted_identity_facts(owner_id,submission_id,identity_hmac,reviewed_by)
          values('${person.id}',gen_random_uuid(),'${fingerprintOf("accepted meanwhile")}','${admin.id}'); select pg_sleep(4); commit;`);
      await new Promise((done) => setTimeout(done, 1500));
      assert.equal(assess(person, taken.fingerprint).blocked, true);
      assert.equal((await accepting).status, 0);
      assert.equal(kit.count(`private.posting_route_id_holds where owner_id='${person.id}'`), 0);
    });

    // ------------------------------------------------- export and history
    await check("the export gives the member its approvals, without what staff noted", () => {
      const person = shop("export");
      const taken = world.reviewedId("stops-export-taken", admin);
      assess(person, taken.fingerprint);
      stop(person);
      const rows = exported(person).posting_route_approvals;
      assert.equal(rows.length, 1);
      assert.deepEqual(
        [rows[0].route, rows[0].approved_name, rows[0].phone, rows[0].confirmed_name],
        ["shop_visit", "Synthetic Corner Store", person.phone, "Synthetic Person"]
      );
      assert.notEqual(rows[0].stopped_at, null);
      const text = JSON.stringify(exported(person));
      for (const secret of [
        "Synthetic reason of a stop",
        person.print,
        taken.fingerprint,
        visitor.id,
        admin.id,
        "route_key",
      ])
        assert.ok(!text.includes(secret), secret);
      q(
        `set session_replication_role=replica; update private.posting_route_identities set corrected_at=now() where owner_id='${person.id}';`
      );
      const corrected = exported(person).posting_route_approvals[0];
      assert.deepEqual([corrected.confirmed_name, corrected.person_confirmed_at], [null, null]);
      assert.equal(corrected.approved_name, "Synthetic Corner Store");
      assert.deepEqual(exported(world.user("stops-empty")).posting_route_approvals, []);
    });
    await check("the staff history lists what staff did on a posting route", () => {
      const person = shop("history");
      const taken = world.reviewedId("stops-history-taken", admin);
      assess(person, taken.fingerprint);
      q(clearSql(admin, person));
      const { stop_id: id } = stop(person);
      json(reviewSql(admin2, id, json(proposeSql(governor, id)).proposed_at, false));
      restore(id);
      const steps =
        json(`select jsonb_agg(jsonb_build_array(action,actor_id,reason) order by occurred_at)
        from private.frontend_staff_nonpayment_audit_events
        where target_id='${person.id}' and (action like 'posting_route:restore%' or action='posting_route:stopped');`);
      assert.deepEqual(steps, [
        ["posting_route:stopped", visitor.id, "Synthetic reason of a stop"],
        ["posting_route:restore_proposed", governor.id, REASON],
        ["posting_route:restore_rejected", admin2.id, null],
        ["posting_route:restore_proposed", admin.id, REASON],
        ["posting_route:restored", admin2.id, REASON],
      ]);
      for (const change of [
        "update private.posting_route_proposal_events set reason='Another reason'",
        "update private.posting_route_proposal_events set owner_id=null",
        "delete from private.posting_route_proposal_events",
      ])
        fails(`${change} where owner_id='${person.id}';`, "23514", /append-only/);
      q(`select internal.end_posting_route('${person.id}','Synthetic end');`);
      const seen =
        q(`select string_agg(distinct action,',' order by action) from private.frontend_staff_nonpayment_audit_events
        where target_id='${person.id}' and action like 'posting_route:%';`);
      assert.equal(
        seen,
        "posting_route:check_cleared,posting_route:granted,posting_route:independent,posting_route:restore_proposed,posting_route:restore_rejected,posting_route:restored,posting_route:stopped"
      );
      const page = json(
        staff(
          admin,
          `select api.get_frontend_staff_audit_page(jsonb_build_object('page',1,'action','posting_route'));`
        )
      );
      assert.ok(page.items.length > 0);
    });

    // --------------------------------------------- closing and cleaning up
    const restrict = (person) =>
      q(`set session_replication_role=replica;
        with c as (insert into private.evidence_cases(subject_id,kind,status) values('${person.id}','restriction','decided') returning id),
        d as (insert into private.decisions(case_id,action,payload,case_version,reviewed_snapshot,proposed_by,approved_by,approved_at,status,scope_kind)
          select id,'restrict_account','{}',1,'[]','${admin.id}','${admin2.id}',now(),'approved','report_ban' from c returning id)
        select id from d;`);
    const ban = (person) =>
      q(`insert into private.frontend_account_restrictions(decision_id,account_id,kind,reason,emergency,starts_at)
        values('${restrict(person)}','${person.id}','ban','Synthetic restriction',false,now()) returning id;`);
    /** As if everything of this account's approvals happened earlier. */
    const earlier = (person, by) =>
      q(`set session_replication_role=replica;
        update private.posting_route_permissions set granted_at=granted_at-interval '${by}',expires_at=expires_at-interval '${by}',
          ended_at=ended_at-interval '${by}' where owner_id='${person.id}';
        update private.posting_route_id_holds set held_at=held_at-interval '${by}' where owner_id='${person.id}';
        alter table private.posting_route_staff_answers disable trigger posting_route_staff_answers_append_only;
        update private.posting_route_staff_answers set answered_at=answered_at-interval '${by}' where owner_id='${person.id}';
        alter table private.posting_route_staff_answers enable trigger posting_route_staff_answers_append_only;`);
    const rows = (person) =>
      q(`select (select count(*) from private.posting_route_permissions where owner_id='${person.id}')||' '||
        (select count(*) from private.posting_route_permissions where owner_id='${person.id}' and details_cleared_at is null)||' '||
        (select count(*) from private.posting_route_identities where owner_id='${person.id}')||' '||
        (select count(*) from private.posting_route_permission_events e join private.posting_route_permissions r on r.id=e.permission_id where r.owner_id='${person.id}')||' '||
        (select count(*) from private.posting_route_stops s join private.posting_route_permissions r on r.id=s.permission_id where r.owner_id='${person.id}')||' '||
        (select count(*) from private.posting_route_id_holds where owner_id='${person.id}')||' '||
        (select count(*) from private.posting_route_staff_answers where owner_id='${person.id}');`);
    await check("an approval that ran out is ended by the clean-up", () => {
      const person = shop("ran-out");
      earlier(person, "13 months");
      q(
        `insert into private.posting_route_id_holds(owner_id,source,source_id) values('${person.id}','upload',gen_random_uuid());`
      );
      assert.equal(retention().posting_routes.ran_out, 1);
      assert.equal(
        q(
          `select end_reason from private.posting_route_permissions where id='${person.permission}';`
        ),
        "The approval ran out."
      );
      assert.equal(
        kit.count(
          `private.posting_route_permission_events where permission_id='${person.permission}' and event='ended' and actor_id is null`
        ),
        1
      );
    });
    await check(
      "closing ends the approval; erasing and the clean-up remove each table in time",
      () => {
        const person = shop("closing");
        const taken = world.reviewedId("stops-closing-taken", admin);
        assess(person, taken.fingerprint);
        const id = livePost(person);
        const { stop_id: stopId } = stop(person);
        closeAccount(person);
        assert.equal(
          q(
            `select end_reason from private.posting_route_permissions where id='${person.permission}';`
          ),
          "The account was closed."
        );
        assert.equal(rows(person), "1 1 1 3 1 1 4");
        const due = () =>
          q(`set session_replication_role=replica; update private.account_erasures set closed_at=now()-interval '40 days',
          erase_after=now()-interval '40 days'+interval '30 days',blocked_at=null,blocked_reason=null where user_id='${person.id}';`);
        due();
        retention();
        const blocked = () =>
          q(
            `select coalesce(blocked_reason,'-')||' '||(erased_at is not null) from private.account_erasures where user_id='${person.id}';`
          );
        // The hidden post waits for the two people, as any staff hold.
        assert.equal(blocked(), "content_hold false");
        restore(stopId);
        due();
        retention();
        assert.equal(blocked(), "- true");
        assert.equal(kit.count(`private.posts where id='${id}'`), 0);
        assert.equal(rows(person), "1 1 1 4 1 1 4", "the periods run after the account is erased");
        earlier(person, "11 months");
        retention();
        assert.equal(rows(person), "1 1 1 4 1 1 4");
        earlier(person, "2 months");
        // The released hold of a stop stays as long as the stop.
        q(
          `set session_replication_role=replica; update private.frontend_content_holds set released_at=released_at-interval '3 years',applied_at=applied_at-interval '3 years' where account_id='${person.id}';`
        );
        // A legal hold, a fraud hold or an open report keeps everything.
        q(
          `insert into private.legal_holds(subject_id,reason,placed_by) values('${person.id}','Synthetic legal hold','${admin.id}');`
        );
        retention();
        assert.equal(rows(person), "1 1 1 4 1 1 4");
        q(
          `set session_replication_role=replica; delete from private.legal_holds where subject_id='${person.id}';`
        );
        q(`set session_replication_role=replica;
          with c as (insert into private.evidence_cases(subject_id,kind,status) values('${person.id}','restriction','decided') returning id)
          insert into private.evidence_fraud_holds(case_id,placed_by,reason) select id,'${admin.id}','Synthetic fraud hold' from c;`);
        retention();
        assert.equal(rows(person), "1 1 1 4 1 1 4");
        q(`set session_replication_role=replica; delete from private.evidence_fraud_holds where reason='Synthetic fraud hold';
          delete from private.evidence_cases where subject_id='${person.id}' and kind='restriction';`);
        retention();
        assert.equal(rows(person), "1 0 0 4 1 1 4");
        assert.equal(
          q(`select coalesce(approved_name,phone,sign_in_email,address_text,address_key,registration_number,'-')||' '||route||' '||(gathered_by is not null)
          from private.posting_route_permissions where id='${person.permission}';`),
          "- shop_visit true"
        );
        earlier(person, "46 months");
        retention();
        assert.equal(rows(person), "1 0 0 4 1 1 4");
        earlier(person, "2 months");
        assert.equal(retention().posting_routes.history, 1);
        // What waits for the last approval to go follows at the next run.
        assert.equal(retention().posting_routes.checks, 5);
        assert.equal(rows(person), "0 0 0 0 0 0 0");
        // Nothing of the routes keeps the empty sign-in record any more.
        const keeps =
          json(`select jsonb_agg(jsonb_build_array(c.conrelid::regclass::text,a.attname)) from pg_constraint c
          join pg_attribute a on a.attrelid=c.conrelid and a.attnum=c.conkey[1]
          where c.contype='f' and c.confrelid='auth.users'::regclass and c.conrelid::regclass::text like 'private.posting_route%' and c.confdeltype in ('a','r');`);
        assert.ok(keeps.length >= 8);
        for (const [table, column] of keeps)
          assert.equal(
            kit.count(`${table} where ${column}='${person.id}'`),
            0,
            `${table}.${column}`
          );
      }
    );
    await check("an open report pauses the clean-up; only the clean-up clears details", () => {
      const person = shop("reported");
      q(`select internal.end_posting_route('${person.id}','Synthetic end');`);
      const clear = `update private.posting_route_permissions set approved_name=null,phone=null,address_text=null,details_cleared_at=now() where id='${person.permission}';`;
      fails(clear, "23514");
      fails(
        `begin; set local vm.retention='on'; update private.posting_route_permissions set approved_name=null,details_cleared_at=now() where id='${person.permission}'; commit;`,
        "23514",
        /details_check/
      );
      earlier(person, "13 months");
      const id = livePost(person);
      const other = world.user("stops-other-seller");
      const otherPost = livePost(other);
      const shape = (columns, values) =>
        q(`set session_replication_role=replica; insert into private.reports(category,description,status,${columns})
          values('scam','A synthetic report of this post','open',${values}) returning id;`);
      const ip = "repeat('a',43)";
      const [low, high] = [id, otherPost].sort();
      const open = [
        ["post_id,subject_account_id,reporter_ip_hmac", `'${id}','${other.id}',${ip}`],
        ["subject_account_id,reporter_ip_hmac", `'${person.id}',${ip}`],
      ];
      for (const [columns, values] of open) {
        const report = shape(columns, values);
        retention();
        assert.equal(rows(person).slice(0, 5), "1 1 1", columns);
        q(
          `set session_replication_role=replica; delete from private.reports where id='${report}';`
        );
      }
      // The second seller of a duplicate event report.
      const duplicate =
        q(`set session_replication_role=replica; insert into private.reports(report_origin,category,description,status,
          subject_account_id,duplicate_post_a,duplicate_post_b,duplicate_revision_a,duplicate_revision_b,duplicate_owner_b,duplicate_created_by)
          values('staff','duplicate_event','A synthetic duplicate report','open','${other.id}','${low}','${high}',1,1,'${person.id}','${admin.id}') returning id;`);
      retention();
      assert.equal(rows(person).slice(0, 5), "1 1 1");
      q(
        `set session_replication_role=replica; delete from private.reports where id='${duplicate}';`
      );
      retention();
      assert.equal(rows(person).slice(0, 5), "1 0 0");
      // A ban after that still works: it blocks what is left to block.
      ban(person);
      assert.equal(
        q(
          `select coalesce(string_agg(kind,',' order by kind),'') from private.posting_route_blocks where owner_id='${person.id}';`
        ),
        "phone"
      );
      running(approve(ready("same-address")));
    });
    await check("one account that fails or is in use never stops the clean-up", async () => {
      const { session } = psqlSessions(database);
      retention();
      const [broken, busy, fine] = ["broken", "busy", "fine"].map((label) => {
        const person = shop(label);
        q(`select internal.end_posting_route('${person.id}','Synthetic end');`);
        earlier(person, label === "broken" ? "14 months" : "13 months");
        return person;
      });
      q(`create function vmtest.refuse() returns trigger language plpgsql as $$ begin raise exception 'synthetic failure'; end $$;
        create trigger synthetic_failure before update on private.posting_route_permissions for each row
          when (old.id='${broken.permission}') execute function vmtest.refuse();`);
      // Staff are placing a legal hold on this account right now.
      const placing =
        session(`begin; select pg_advisory_xact_lock(hashtextextended('${busy.id}',2408));
        insert into private.legal_holds(subject_id,reason,placed_by) values('${busy.id}','Synthetic legal hold','${admin.id}'); select pg_sleep(6); commit;`);
      await new Promise((done) => setTimeout(done, 1500));
      // Of this one only a row is in use, without the account's lock.
      const used = shop("row-in-use");
      q(`select internal.end_posting_route('${used.id}','Synthetic end');`);
      earlier(used, "13 months");
      const holding = session(
        `begin; select 1 from private.posting_route_identities where owner_id='${used.id}' for update; select pg_sleep(6); commit;`
      );
      await new Promise((done) => setTimeout(done, 1500));
      const result = retention().posting_routes;
      assert.deepEqual([result.failed, result.details], [1, 1]);
      assert.equal(rows(used).slice(0, 5), "1 1 1");
      assert.equal((await holding).status, 0);
      assert.equal(retention().posting_routes.details, 1);
      assert.equal(rows(used).slice(0, 5), "1 0 0");
      assert.equal(rows(fine).slice(0, 5), "1 0 0");
      for (const person of [broken, busy]) assert.equal(rows(person).slice(0, 5), "1 1 1");
      // A table that cannot be read leaves the rest of the clean-up as it is.
      const locking = session(
        "begin; lock table private.posting_route_id_holds in access exclusive mode; select pg_sleep(4); commit;"
      );
      await new Promise((done) => setTimeout(done, 1500));
      const without = retention();
      assert.equal(without.posting_routes.failed, 1);
      assert.ok(Object.keys(without).length > 1);
      assert.equal((await locking).status, 0);
      // One that always fails does not keep the others from their turn.
      const next = shop("next");
      q(`select internal.end_posting_route('${next.id}','Synthetic end');`);
      earlier(next, "13 months");
      for (let turn = 0; turn < 60 && rows(next).slice(0, 5) === "1 1 1"; turn += 1)
        q(
          "select set_config('vm.retention','on',false); select internal.retention_posting_routes(1);"
        );
      assert.equal(rows(next).slice(0, 5), "1 0 0");
      // A report that is being sent in keeps what it is about.
      const reported = shop("being-reported");
      const post = livePost(reported);
      q(`select internal.end_posting_route('${reported.id}','Synthetic end');`);
      earlier(reported, "13 months");
      const sending = session(`begin;
        insert into private.reports(post_id,subject_account_id,category,description,reporter_ip_hmac)
          values('${post}','${reported.id}','scam','A synthetic report of this post',repeat('b',43)); select pg_sleep(5); commit;`);
      await new Promise((done) => setTimeout(done, 1500));
      retention();
      assert.equal(rows(reported).slice(0, 5), "1 1 1");
      assert.equal((await sending).status, 0);
      retention();
      assert.equal(rows(reported).slice(0, 5), "1 1 1");
      assert.equal((await placing).status, 0);
      assert.equal(retention().posting_routes.details, 0);
      q("drop trigger synthetic_failure on private.posting_route_permissions;");
      assert.equal(retention().posting_routes.details, 1);
      assert.equal(rows(broken).slice(0, 5), "1 0 0");
    });
    await check("blocks go at their own end", () => {
      const person = shop("blocks");
      ban(person);
      const open = () => kit.count(`private.posting_route_blocks where owner_id='${person.id}'`);
      assert.equal(open(), 3);
      q(
        `update private.posting_route_blocks set blocked_at=blocked_at-interval '4 years 11 months',retain_until=blocked_at-interval '4 years 11 months'+interval '5 years' where owner_id='${person.id}';`
      );
      retention();
      assert.equal(open(), 3);
      q(
        `update private.posting_route_blocks set blocked_at=now()-interval '5 years 1 day',retain_until=now()-interval '5 years 1 day'+interval '5 years' where owner_id='${person.id}';`
      );
      assert.equal(retention().posting_routes.blocks, 3);
      assert.equal(open(), 0);
    });
    await check("two staff members release a block of an erased account, never their own", () => {
      const person = shop("erased");
      ban(person);
      q(
        `set session_replication_role=replica; update private.posting_route_blocks set owner_id=null where owner_id='${person.id}';`
      );
      const block = (kind, value) =>
        q(
          `select id from private.posting_route_blocks where owner_id is null and kind='${kind}' and value='${value}';`
        );
      const id = block("phone", person.phone);
      const offer = (who, one = id) =>
        inside(who, `select internal.propose_posting_route_block_release('${one}','${REASON}');`);
      const decide = (who, at, one = id) =>
        inside(who, `select internal.review_posting_route_block_release('${one}','${at}',true);`);
      const without = world.staffUser("stops-no-id", "admin");
      fails(offer(without), "42501", NOT_ALLOWED);
      fails(offer(visitor), "42501");
      const own = reviewer("stops-own-number", "admin");
      q(`set session_replication_role=replica; insert into private.verification_phone_proofs(owner_id,challenge_id,phone,revoked_at)
        values('${own.id}',gen_random_uuid(),'${person.phone}',now());`);
      fails(offer(own), "42501", NOT_ALLOWED);
      const at = json(offer(admin)).proposed_at;
      fails(decide(admin, at), "42501", NOT_ALLOWED);
      fails(decide(own, at), "42501", NOT_ALLOWED);
      assert.deepEqual(json(decide(admin2, at)), {
        block_id: id,
        status: "released",
        still_blocked: false,
      });
      const face = block("identity", person.print);
      world.pastIdentity(own, admin, person.print);
      fails(offer(own, face), "42501", NOT_ALLOWED);
      assert.equal(
        json(decide(admin2, json(offer(admin, face)).proposed_at, face)).status,
        "released"
      );
    });
    await check("nobody releases their own detail once the approval's details are gone", () => {
      const person = shop("details-gone");
      const restriction = ban(person);
      q(`select internal.end_posting_route('${person.id}','Synthetic end');`);
      earlier(person, "13 months");
      retention();
      assert.equal(rows(person).slice(0, 5), "1 0 0");
      const id = q(
        `select id from private.posting_route_blocks where owner_id='${person.id}' and kind='identity';`
      );
      const own = reviewer("stops-own-id", "admin");
      answer(own, person);
      const offer = (who) =>
        inside(who, `select internal.propose_posting_route_block_release('${id}','${REASON}');`);
      world.pastIdentity(own, admin, person.print);
      fails(offer(own), "42501", NOT_ALLOWED);
      const liftSql = (who) =>
        staff(who, `select api.lift_frontend_account_restriction('${restriction}',1,'${REASON}');`);
      fails(liftSql(own), "42501", NOT_ALLOWED);
      // A wrongly confirmed person of their own never counts against them.
      const corrected = shop("corrected-staff");
      q(`set session_replication_role=replica;
        update private.posting_route_identities set identity_hmac='${person.print}',corrected_at=now() where owner_id='${corrected.id}';
        update private.posting_route_identities set owner_id='${governor.id}' where owner_id='${corrected.id}';`);
      assert.equal(json(offer(governor)).status, "proposed");
      // A number their own approval still records does.
      const phone = q(
        `select id from private.posting_route_blocks where owner_id='${person.id}' and kind='phone';`
      );
      const recorded = reviewer("stops-recorded-number", "admin");
      answer(recorded, person);
      q(`set session_replication_role=replica;
        update private.posting_route_permissions set owner_id='${recorded.id}',phone='${person.phone}' where owner_id='${corrected.id}';`);
      fails(
        inside(
          recorded,
          `select internal.propose_posting_route_block_release('${phone}','${REASON}');`
        ),
        "42501",
        NOT_ALLOWED
      );
      const lifter = reviewer("stops-lifter", "admin");
      answer(lifter, person);
      assert.equal(json(liftSql(lifter)).status, "lifted");
    });
    await check("the rollback refuses for any one kind of record, with both routes off", () => {
      q(`update private.posting_route_settings set mode='off';
        alter table private.posting_route_settings drop constraint posting_route_settings_mode_check;
        alter table private.posting_route_settings add constraint posting_route_settings_mode_check check (mode = 'off');`);
      const script = kit.rollbackSql.replace(/^begin;$/m, "");
      for (const table of ALL_TABLES) {
        assert.ok(kit.count(`private.${table}`) > 0, `${table} holds a record`);
        const others = ALL_TABLES.filter((name) => name !== table);
        fails(
          `begin; set local session_replication_role=replica;
          ${others.map((name) => `delete from private.${name};`).join("\n")}
          set local session_replication_role=origin;
          ${script}`,
          "55000",
          /records exist/
        );
      }
    });
  }
);
