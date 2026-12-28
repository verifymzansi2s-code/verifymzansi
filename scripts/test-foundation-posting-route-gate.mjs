#!/usr/bin/env node
// Behaviour checks for 20261227211500_posting_route_gate.sql: sending,
// editing, approving and putting back a post, and the readiness answer, accept
// an accepted ID review exactly as before, or a running approval on an open
// posting route that covers the post.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate, with the synthetic world of the staff payment checks and the reviewed
// internal.current_verified_identity. Both routes are off and stay off in every
// real database; they are opened here only, by removing a table check from the
// throwaway database.
//
//   node --import tsx scripts/test-foundation-posting-route-gate.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { executeGrants, sqlJsonb, sqlLiteral } from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  checkBodiesPreflightAndApply,
  fingerprintOf,
  functionBodyMd5,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261227211500_posting_route_gate.sql";
const BASE = "20261226024500_posting_route_base.sql";
const LABEL = "posting route gate";
const KEY = "internal.posting_permission_key(uuid,uuid)";
const READY = "internal.assert_posting_verification_ready(uuid,boolean)";
const READINESS = "internal.get_owner_verification_readiness()";
const RELEASE = "internal.release_frontend_content_hold(uuid,integer,text)";
const IDENTITY = "internal.current_verified_identity(uuid)";
const MODE = "internal.posting_route_mode(text)";
const BODIES = {
  [KEY]: ["fc183bc653418c022105aee875f664b3", "20d8050f04685e4de6a22e1ffd28cd2d"],
  [READY]: ["45e28fa96d190f50aa15b1a106685680", "757b549981a9a93dec929c81c890ef2b"],
  [READINESS]: ["59e8fdc69424e8aded2604ec92979f6c", "961a48161dafda3327c51652257eaae9"],
  [RELEASE]: ["c975e7b75ad113c28018d36477c953f7", "099c9915eee1b29047add1d253953ef2"],
};
const NOT_APPLIED = /^posting route gate: update not applied; approvals: 0; open routes: 0$/;
const APPLIED = /^posting route gate: already applied; approvals: 0; open routes: 0$/;
const NONE = { anon: false, authenticated: false, service_role: false };
const REFUSED =
  "42501 complete identity verification before posting (posting_verification_required)";
const REASON = "Synthetic reason";
const JOHANNESBURG = "gp_johannesburg";

const SETUP = { update: UPDATE, label: "gate", title: "Posting route gate" };
await runTwoAdminUpdateCheck(SETUP, async ({ database, check, kit, world, admin }) => {
  const { q, json, fails, member, staff, run } = kit;
  // The world replaces the ID check with a stand-in; these checks need the real one.
  q(
    readFileSync(
      "database/foundation/current/functions/internal/current_verified_identity.sql",
      "utf8"
    )
  );
  q(`create function vmtest.gate_post(p_owner uuid,p_kind text,p_area text) returns uuid language plpgsql as $$
    declare pid uuid:=vmtest.post(p_owner,p_kind,p_area); cover uuid:=gen_random_uuid(); begin
      if p_kind='listing' then update private.posts set category_key='other_items',activity_key=null where id=pid; end if;
      insert into private.media_objects(id,owner_id,kind,object_key,declared_bytes,size_bytes,sha256,mime,width,height,state)
        values(cover,p_owner,'image','media/'||cover,1024,1024,encode(sha256(convert_to(cover::text,'UTF8')),'hex'),'image/jpeg',800,600,'ready');
      insert into private.post_media(post_id,object_id,purpose,position) values(pid,cover,'cover',0);
      if p_kind='business' then update private.business_details set business_type='standalone_shop' where post_id=pid;
      else insert into private.post_contacts(post_id,post_kind,channels) values(pid,p_kind,array['form']); end if;
      if p_kind='event' then insert into private.event_details(post_id,starts_at,ends_at,timezone)
        values(pid,date_trunc('milliseconds',now()+interval '20 days'),date_trunc('milliseconds',now()+interval '21 days'),'Africa/Johannesburg'); end if;
      return pid;
    end$$;
    create function vmtest.hide(p_post uuid,p_staff uuid) returns uuid language plpgsql as $$
    declare post private.posts; hold uuid:=gen_random_uuid(); begin
      select * into post from private.posts where id=p_post for update;
      insert into private.frontend_post_hold_state(post_id,prior_status,prior_reason,hidden_revision)
        values(post.id,post.status,post.status_reason,post.revision+1);
      update private.posts set status='paused',status_reason='staff_hidden',revision=revision+1 where id=post.id;
      insert into private.frontend_content_holds(id,post_id,account_id,actor_id,reason,applied_at)
        values(hold,post.id,post.owner_id,p_staff,'Synthetic staff visibility hold',clock_timestamp());
      return hold;
    end$$;`);

  // --------------------------------------------------------------- people
  /** The posting terms accepted and a running plan slot for several posts. */
  const ready = (person) => {
    q(`insert into private.posting_terms_acceptances(owner_id,version,document_hash)
        select '${person.id}',v.version,v.document_hash from private.posting_terms_current c
          join private.posting_terms_versions v using(version) where c.singleton on conflict do nothing;
      insert into private.entitlements(owner_id,source,granted_by,slot_capacity,max_photos,max_videos,starts_at,ends_at)
        values('${person.id}','staff_grant','${admin.id}',4,10,1,now()-interval '1 day',now()+interval '20 days');`);
    return person;
  };
  const withoutId = (label, phone) => {
    const person = ready({ ...world.user(label), phone });
    q(`set session_replication_role=replica;
      insert into private.verification_phone_proofs(owner_id,challenge_id,phone)
        values('${person.id}',gen_random_uuid(),'${phone}');
      insert into private.verification_localities(owner_id,province_id,city_id)
        values('${person.id}','gp','${JOHANNESBURG}');`);
    return person;
  };
  // Staff review posts only with an accepted ID review of their own.
  const reviewer = (label, role) => {
    const person = world.staffUser(label, role);
    q(`select vmtest.reviewed('${person.id}','${admin.id}','${fingerprintOf(label)}');`);
    return person;
  };
  const governor = reviewer("gate-governor", "governor");
  const checker = reviewer("gate-checker", "admin");
  const moderator = world.staffUser("gate-moderator", "moderator");

  // ------------------------------------------------------------- commands
  const row = (id) =>
    json(`select to_jsonb(p)-'description' from private.posts p where p.id='${id}';`);
  const draft = (owner, kind = "business", area = "business") =>
    q(`select vmtest.gate_post('${owner.id}','${kind}','${area}');`);
  const submitSql = (owner, id) =>
    member(owner, `select api.submit_post('${id}',${row(id).revision});`);
  const claim = (id) => json(staff(governor, `select api.claim_queue_item('post','${id}');`));
  const approveSql = (id, lease) =>
    staff(
      governor,
      `select api.moderate_post(p_post_id=>'${id}',p_expected_revision=>${row(id).revision},p_decision=>'approve',
        p_reason=>null,p_claim_generation=>'${lease.claim_generation}',p_claim_nonce=>'${lease.claim_nonce}');`
    );
  const editSql = (owner, id) =>
    member(owner, `select api.create_post_edit('${id}',${row(id).revision});`);
  // No API role may run it: it is reached through a decided appeal, whose
  // staff session it reads again.
  const releaseSql = (hold) =>
    staff(
      checker,
      `reset role; select internal.release_frontend_content_hold('${hold}',1,'Synthetic review found no problem');`
    );
  const hide = (id) => q(`select vmtest.hide('${id}','${governor.id}');`);
  const actionSql = (owner, id, action, kind = "business", area = "business") =>
    member(
      owner,
      `select api.execute_my_frontend_post_action('${randomUUID()}','${id}',${row(id).revision},'${action}','${kind}','${area}');`
    );
  const readinessSql = (owner) => member(owner, "select api.get_owner_verification_readiness();");
  /** A command's answer without ids and times, or its error as one line. */
  const outcome = (sql) => {
    const result = run(sql);
    if (result.status === 0) {
      const line = result.stdout.trim().split("\n").at(-1);
      return JSON.parse(
        line
          .replace(/"[0-9a-f]{8}-[0-9a-f-]{27}"/g, '"id"')
          .replace(/"\d{4}-\d\d-\d\dT[^"]+"/g, '"time"')
      );
    }
    const error = /ERROR:\s+([0-9A-Z]{5}): (.*)/.exec(result.stderr);
    const detail = /DETAIL:\s+(.*)/.exec(result.stderr);
    return `${error[1]} ${error[2].trim()}${detail ? ` (${detail[1].trim()})` : ""}`;
  };
  /** The outcome of `sql` after `change`; nothing of either is kept. */
  const attempt = (change, sql) =>
    outcome(`begin; set local session_replication_role=replica; ${change}
      set local session_replication_role=origin;\n${sql}\nrollback;`);

  /**
   * One member's whole way through every place that asks the posting check:
   * readiness, sending each kind of post, approval, an edit sent and applied,
   * a post taken offline and put back, and a staff hold released.
   */
  const journey = (person) => {
    const seen = [["readiness", outcome(readinessSql(person))]];
    for (const [kind, area] of [
      ["business", "business"],
      ["business", "tourism_events"],
      ["listing", "market"],
      ["event", "tourism_events"],
    ]) {
      const step = (name, value) => seen.push([`${kind} ${area} ${name}`, value]);
      const id = draft(person, kind, area);
      step("submit", outcome(submitSql(person, id)));
      if (row(id).status !== "pending_moderation") {
        // As if it was sent while the check still passed.
        q(`set session_replication_role=replica;
          update private.posts set status='pending_moderation',submitted_at=now() where id='${id}';`);
        step("approve", outcome(approveSql(id, claim(id))));
        letGo(id);
        continue;
      }
      step("approve", outcome(approveSql(id, claim(id))));
      const edit = json(editSql(person, id)).id;
      q(`update private.posts set title='Fixture edited title' where id='${edit}';`);
      step("submit edit", outcome(submitSql(person, edit)));
      step("apply edit", outcome(approveSql(edit, claim(edit))));
      assert.equal(row(id).title, "Fixture edited title");
      step("hold release", outcome(releaseSql(hide(id))));
      step("status after the release", row(id).status);
      step("take offline", outcome(actionSql(person, id, "deactivate", kind, area)));
      step("put back", outcome(actionSql(person, id, "reactivate", kind, area)));
      step("status at the end", row(id).status);
    }
    return seen;
  };
  /** The reviewer hands the post back: they may hold only so many. */
  const letGo = (id) =>
    q(`update private.queue_claims set claimed_by=null,claim_nonce=null,claimed_at=null,
      claim_expires_at=null,renewals=0 where post_id='${id}';`);
  /** The ID review ends while a post waits, and while another is held. */
  const endedReview = (label) => {
    const person = ready(world.reviewedId(label, admin));
    const [waiting, held] = [draft(person), draft(person)];
    for (const id of [waiting, held]) json(submitSql(person, id));
    json(approveSql(held, claim(held)));
    const hold = hide(held);
    const lease = claim(waiting);
    q(`set session_replication_role=replica;
      update private.accepted_identity_facts set revoked_at=now() where owner_id='${person.id}';`);
    const seen = [
      outcome(readinessSql(person)),
      outcome(approveSql(waiting, lease)),
      outcome(releaseSql(hold)),
      row(held).status_reason,
    ];
    letGo(waiting);
    return seen;
  };
  const everyone = (when) => ({
    reviewed: journey(ready(world.reviewedId(`gate-reviewed-${when}`, admin))),
    "without an ID review": journey(
      withoutId(
        `gate-plain-${when}`,
        { before: "+27830000091", after: "+27830000092", "rolled-back": "+27830000093" }[when]
      )
    ),
    "without anything": journey(ready(world.user(`gate-new-${when}`))),
    "review ended": endedReview(`gate-ended-${when}`),
  });

  // --------------------------------------------------- before, then apply
  let before;
  await check("before the update: what each kind of member gets", () => {
    before = everyone("before");
    const reviewed = Object.fromEntries(before.reviewed);
    assert.equal(before.reviewed.length, 37);
    assert.deepEqual(reviewed.readiness, {
      verification_ready: true,
      phone_verified: true,
      locality_confirmed: true,
    });
    for (const post of [
      "business business",
      "business tourism_events",
      "listing market",
      "event tourism_events",
    ]) {
      assert.equal(reviewed[`${post} submit`].status, "pending_moderation");
      assert.equal(reviewed[`${post} apply edit`].status, "merged");
      assert.equal(reviewed[`${post} hold release`].restored, true);
      assert.equal(reviewed[`${post} status at the end`], "live");
    }
    for (const name of ["without an ID review", "without anything"]) {
      assert.equal(before[name].length, 9);
      for (const [step, value] of before[name].slice(1)) assert.equal(value, REFUSED, step);
    }
    assert.equal(before["review ended"][1], REFUSED);
    assert.equal(before["review ended"][2].restored, false);
  });

  const definition = (signature) => q(`select pg_get_functiondef('${signature}'::regprocedure);`);
  const drift = (signature) =>
    q(
      `do $$begin execute replace(pg_get_functiondef('${signature}'::regprocedure),'AS $function$','AS $function$ '); end$$;`
    );
  /** What the update must leave alone: arguments, owner, settings and grants. */
  const settings = () =>
    json(`select jsonb_object_agg(p.oid::regprocedure::text,jsonb_build_array(pg_get_userbyid(p.proowner),p.prosecdef,
        p.provolatile,p.proconfig,p.proisstrict,p.proparallel,l.lanname,pg_get_function_result(p.oid),pg_get_function_arguments(p.oid),
        (select jsonb_agg(a.grantee::regrole::text||a.privilege_type order by a.grantee::regrole::text)
          from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a)))
      from pg_proc p join pg_language l on l.oid=p.prolang where p.oid in (${Object.keys(BODIES)
        .map((signature) => `'${signature}'::regprocedure`)
        .join(",")});`);
  const others = () =>
    json(`select jsonb_object_agg(p.oid::regprocedure::text,md5(pg_get_functiondef(p.oid)||coalesce(p.proacl::text,'')))
      from pg_proc p join pg_namespace n on n.oid=p.pronamespace
      where n.nspname in('api','internal') and p.prokind='f'
        and p.oid not in (${Object.keys(BODIES)
          .map((signature) => `'${signature}'::regprocedure`)
          .join(",")});`);
  const settingsBefore = settings();
  const othersBefore = others();
  const modeCheck = (table, column, rule) => {
    const name = `${table}_${column}_check`;
    q(
      `alter table private.${table} drop constraint ${name}, add constraint ${name} check (${rule});`
    );
  };

  await check(
    "a first run refuses another ID check, changed settings and a replaced mode check",
    () => {
      const refusedWith = (message, problem) => {
        assert.match(fails(kit.step.sql, "55000"), message);
        const [summary, ...problems] = kit.preflight();
        assert.match(summary[1], /^posting route gate: unexpected state;/);
        assert.equal(problems.length, 1);
        assert.match(problems[0][1], problem);
      };
      for (const signature of [IDENTITY, MODE]) {
        const live = definition(signature);
        drift(signature);
        refusedWith(
          /precondition: internal\.\w+\(\w+\) is not the reviewed body/,
          /neither the reviewed/
        );
        q(`${live};`);
      }
      for (const [signature, damage, repair] of [
        [
          KEY,
          "grant execute on function %s to authenticated",
          "revoke execute on function %s from authenticated",
        ],
        [
          READY,
          "grant execute on function %s to service_role",
          "revoke execute on function %s from service_role",
        ],
        [
          READINESS,
          "revoke execute on function %s from authenticated",
          "grant execute on function %s to authenticated",
        ],
        [RELEASE, "alter function %s security invoker", "alter function %s security definer"],
        [KEY, "alter function %s security definer", "alter function %s security invoker"],
        [IDENTITY, "alter function %s stable", "alter function %s volatile"],
        [
          READY,
          "alter function %s set search_path to 'public'",
          "alter function %s set search_path to 'pg_catalog'",
        ],
      ]) {
        q(`${damage.replace("%s", signature)};`);
        refusedWith(/the settings or grants of .* were changed/, /^the settings or grants of /);
        q(`${repair.replace("%s", signature)};`);
      }
      for (const [table, column] of [
        ["posting_route_settings", "mode"],
        ["posting_route_mode_events", "to_mode"],
      ]) {
        modeCheck(table, column, `${column} in ('off','on')`);
        refusedWith(
          /a check that allows only off was replaced/,
          /replaced a check that allows only off/
        );
        modeCheck(table, column, `${column} = 'off'`);
      }
      assert.match(kit.preflight()[0][1], NOT_APPLIED);
    }
  );

  await checkBodiesPreflightAndApply(kit, database, check, {
    label: LABEL,
    bodies: BODIES,
    notApplied: NOT_APPLIED,
    applied: APPLIED,
    rows: 2,
  });

  await check("after the update: every kind of member gets the same answers", () => {
    assert.deepEqual(everyone("after"), before);
    assert.equal(
      q(`select count(*) from auth.users u where internal.posting_permission_key(u.id,null)
        is distinct from internal.current_verified_identity(u.id);`),
      "0"
    );
  });

  await check(
    "only the four bodies changed: settings, grants and every other function stay",
    () => {
      for (const [signature, [, applied]] of Object.entries(BODIES))
        assert.equal(functionBodyMd5(kit, signature), applied, signature);
      assert.deepEqual(settings(), settingsBefore);
      assert.deepEqual(others(), othersBefore);
      assert.deepEqual(executeGrants(json, Object.keys(BODIES)), {
        [KEY]: NONE,
        [READY]: NONE,
        [READINESS]: { ...NONE, authenticated: true },
        [RELEASE]: NONE,
      });
    }
  );

  const companion = (folder, suffix) =>
    readFileSync(`database/foundation/${folder}/${BASE.replace(/\.sql$/, suffix)}`, "utf8");
  const intact = () => {
    assert.equal(kit.preflight().length, 1);
    assert.match(kit.preflight()[0][1], APPLIED);
  };
  await check("a repeated run and the rollback refuse a later body and keep it", () => {
    for (const signature of Object.keys(BODIES)) {
      const live = definition(signature);
      drift(signature);
      const later = functionBodyMd5(kit, signature);
      assert.match(fails(kit.step.sql, "55000"), /is not the reviewed body/);
      assert.match(fails(kit.rollbackSql, "55000"), /is not the body of this update; fix forward/);
      assert.equal(functionBodyMd5(kit, signature), later);
      q(`${live};`);
    }
    // One function back at its earlier body: only part of the update.
    const live = definition(READINESS);
    q(
      `${live.replace("internal.posting_permission_key(actor,null)", "internal.current_verified_identity(actor)")};`
    );
    assert.equal(functionBodyMd5(kit, READINESS), BODIES[READINESS][0]);
    assert.match(fails(kit.step.sql, "55000"), /3 of 4 functions have this update's body/);
    assert.match(kit.preflight()[1][1], /only part of the update is present/);
    q(`${live};`);
    intact();
  });

  await check("the base update and its rollback refuse once this update is applied", () => {
    const fingerprint = kit.fingerprint();
    const baseSql = readFileSync(`database/foundation/updates/${BASE}`, "utf8");
    assert.match(fails(baseSql, "55000"), /has another body than this update gives it/);
    assert.match(
      fails(companion("rollback", ".down.sql"), "55000"),
      /is not the body of this update/
    );
    assert.equal(kit.fingerprint(), fingerprint);
    // Also when only the callers are left: they use the base.
    const live = definition(KEY);
    q(
      `${q(`select $base$${/create or replace function internal\.posting_permission_key[\s\S]*?\$function\$;/i.exec(kit.rollbackSql)[0]}$base$;`)}`
    );
    assert.match(
      fails(companion("rollback", ".down.sql"), "55000"),
      /other functions use the posting route base/
    );
    q(`${live};`);
    intact();
  });

  await check("the rollback refuses while another function uses the routes", () => {
    q(
      "create function api.synthetic_reader() returns text language sql begin atomic select internal.posting_route_mode('company'); end;"
    );
    assert.match(
      fails(kit.rollbackSql, "55000"),
      /other functions use the posting routes: .*synthetic_reader/
    );
    q("drop function api.synthetic_reader();");
    intact();
  });

  // ------------------------------------------- a route opened in this test
  const otherCity = q(
    `select id from private.cities where id<>'${JOHANNESBURG}' and province_id='gp' order by id limit 1;`
  );
  const shop = withoutId("gate-shop", "+27830000001");
  const company = withoutId("gate-company", "+27830000002");
  const plain = withoutId("gate-none", "+27830000003");
  const both = ready(world.reviewedId("gate-both", admin));
  both.phone = q(
    `select phone from private.verification_phone_proofs where owner_id='${both.id}' and revoked_at is null;`
  );
  const approve = (person, address, input = {}) => {
    const values = {
      owner_id: person.id,
      route: "shop_visit",
      approved_name: "Synthetic Corner Store",
      phone: person.phone,
      city_id: JOHANNESBURG,
      address_text: address,
      gathered_by: moderator.id,
      approved_by: governor.id,
      ...input,
    };
    const names = Object.keys(values).filter((name) => values[name] !== null);
    q(`insert into private.posting_route_permissions(${names.join(",")},expires_at)
      values(${names.map((name) => sqlLiteral(values[name])).join(",")},now()+interval '6 months');`);
    return q(
      `select route_key from private.posting_route_permissions where owner_id='${person.id}' and ended_at is null;`
    );
  };
  const shopKey = approve(shop, "12 Example Street");
  const companyKey = approve(company, null, {
    route: "company",
    registration_number: "2020/000001/07",
    sign_in_email: company.email,
  });
  approve(both, "7 Reviewed Lane");
  const keySql = (person, post) =>
    `select to_jsonb(coalesce(internal.posting_permission_key('${person.id}',${post ? `'${post}'` : "null"}),'none'));`;
  const setMode = (mode, route) =>
    q(`insert into private.posting_route_settings(route,mode) select r,'${mode}' from unnest(array['shop_visit','company']) r
        where ${route ? `r='${route}'` : "true"} on conflict(route) do update set mode=excluded.mode;`);
  const READY_TO_POST = {
    verification_ready: true,
    phone_verified: true,
    locality_confirmed: true,
  };
  const NOT_READY = { ...READY_TO_POST, verification_ready: false };

  // Posts of the shop at every stage, made while its route is open.
  let sent, waiting, waitingLease, live, edit, editWaiting, editLease, hold, held;
  await check("an open route: an approved shop sends, edits and gets back its own post", () => {
    for (const [table, column] of [
      ["posting_route_settings", "mode"],
      ["posting_route_mode_events", "to_mode"],
    ])
      modeCheck(table, column, `${column} in ('off','existing_only','on')`);
    for (const mode of ["existing_only", "on"]) {
      setMode(mode);
      assert.equal(outcome(keySql(shop, null)), shopKey);
      assert.deepEqual(outcome(readinessSql(shop)), READY_TO_POST);
      const id = draft(shop);
      assert.equal(outcome(keySql(shop, id)), shopKey);
      assert.equal(attempt("", submitSql(shop, id)).status, "pending_moderation");
    }
    [sent, waiting, live, held] = [draft(shop), draft(shop), draft(shop), draft(shop)];
    for (const id of [waiting, live, held]) json(submitSql(shop, id));
    waitingLease = claim(waiting);
    for (const id of [live, held]) assert.equal(json(approveSql(id, claim(id))).status, "live");
    // A whole edit, then one that stays waiting.
    const first = json(editSql(shop, live)).id;
    q(`update private.posts set title='Fixture edited title' where id='${first}';`);
    json(submitSql(shop, first));
    assert.equal(json(approveSql(first, claim(first))).status, "merged");
    assert.equal(row(live).title, "Fixture edited title");
    assert.equal(attempt("", releaseSql(hide(held))).restored, true);
    hold = q(
      `select id from private.frontend_content_holds where post_id='${held}' and released_at is null;`
    );
    edit = json(editSql(shop, live)).id;
    q(`update private.posts set title='Fixture edited again' where id='${edit}';`);
  });

  const MIXED = "alter table private.posts drop constraint posts_check;";
  const account = (person, change) =>
    `update private.posting_route_permissions set ${change} where owner_id='${person.id}' and ended_at is null;`;
  const RUNNING_OUT = {
    paused: "paused_at=now(),pause_reason='Paused by staff'",
    stopped: "stopped_at=now(),stop_reason='Stopped by staff'",
    ended: "ended_at=now(),end_reason='Ended normally'",
    expired: "granted_at=now()-interval '2 days',expires_at=now()-interval '1 second'",
    "future-dated": "granted_at=now()+interval '1 day'",
    "another phone": "phone='+27830000099'",
  };
  /** Every place that asks the check for the shop's posts, after `change`. */
  const places = (change) => ({
    key: attempt(change, keySql(shop, sent)),
    submit: attempt(change, submitSql(shop, sent)),
    approve: attempt(change, approveSql(waiting, waitingLease)),
    "submit edit": attempt(change, submitSql(shop, edit)),
    release: attempt(change, releaseSql(hold)).restored,
  });
  const CLOSED = {
    key: "none",
    submit: REFUSED,
    approve: REFUSED,
    "submit edit": REFUSED,
    release: false,
  };

  await check("an approval that is not running, or whose account changed, opens nothing", () => {
    const open = places("");
    assert.equal(open.key, shopKey);
    assert.equal(open.submit.status, "pending_moderation");
    assert.equal(open.approve.status, "live");
    assert.equal(open["submit edit"].status, "pending_moderation");
    assert.equal(open.release, true);
    const changes = {
      ...Object.fromEntries(
        Object.entries(RUNNING_OUT).map(([name, change]) => [name, account(shop, change)])
      ),
      "phone changed": `update private.verification_phone_proofs set phone='+27830000098' where owner_id='${shop.id}';`,
      "phone no longer proven": `update private.verification_phone_proofs set revoked_at=now() where owner_id='${shop.id}';`,
      "no area": `delete from private.verification_localities where owner_id='${shop.id}';`,
      "route off": "update private.posting_route_settings set mode='off' where route='shop_visit';",
      "no setting": "delete from private.posting_route_settings where route='shop_visit';",
      "approval of someone else": `update private.posting_route_permissions set owner_id='${plain.id}' where owner_id='${shop.id}';`,
    };
    for (const [name, change] of Object.entries(changes)) {
      assert.deepEqual(places(change), CLOSED, name);
      assert.equal(attempt(change, readinessSql(shop)).verification_ready, false, name);
      assert.equal(attempt(change, keySql(shop, null)), "none", name);
    }
    for (const [name, change] of Object.entries(RUNNING_OUT))
      assert.equal(attempt(account(company, change), keySql(company, null)), "none", name);
  });

  await check("a closed account gets nothing", () => {
    for (const change of ["deleted_at=now()", "banned_until=now()+interval '1 day'"]) {
      const sql = `update auth.users set ${change} where id='${shop.id}';`;
      for (const post of [null, sent]) assert.equal(attempt(sql, keySql(shop, post)), "none");
      assert.match(attempt(sql, submitSql(shop, sent)), /^42501 /);
      assert.match(attempt(sql, readinessSql(shop)), /^42501 /);
      assert.equal(attempt(sql, approveSql(waiting, waitingLease)), REFUSED);
      assert.equal(attempt(sql, releaseSql(hold)).restored, false);
    }
  });

  await check("one route never opens the other; a company post gets no key", () => {
    const closed = (route) =>
      `update private.posting_route_settings set mode='off' where route='${route}';`;
    assert.equal(attempt(closed("company"), keySql(shop, sent)), shopKey);
    assert.equal(attempt(closed("shop_visit"), keySql(shop, sent)), "none");
    assert.equal(attempt(closed("shop_visit"), keySql(company, null)), companyKey);
    assert.equal(attempt(closed("company"), keySql(company, null)), "none");
    assert.deepEqual(outcome(readinessSql(company)), READY_TO_POST);
    for (const change of ["email='other@example.invalid'", "email_confirmed_at=null"])
      assert.equal(
        attempt(`update auth.users set ${change} where id='${company.id}';`, keySql(company, null)),
        "none",
        change
      );
    for (const [kind, area] of [
      ["business", "business"],
      ["listing", "market"],
    ]) {
      const id = draft(company, kind, area);
      assert.equal(outcome(keySql(company, id)), "none");
      assert.equal(outcome(submitSql(company, id)), REFUSED);
    }
  });

  await check("only the owner's own business post in the Business area", () => {
    for (const [kind, area] of [
      ["listing", "market"],
      ["event", "tourism_events"],
      ["business", "tourism_events"],
    ]) {
      const id = draft(shop, kind, area);
      assert.equal(outcome(keySql(shop, id)), "none", `${kind} ${area}`);
      assert.equal(outcome(submitSql(shop, id)), REFUSED, `${kind} ${area}`);
    }
    // Each rule alone: the other facts of the post stay right (a table check
    // refuses such mixed posts, so it goes too).
    for (const change of ["kind='listing'", "area='market'", `owner_id='${plain.id}'`])
      assert.equal(
        attempt(
          `${MIXED} update private.posts set ${change} where id='${sent}';`,
          keySql(shop, sent)
        ),
        "none",
        change
      );
    const theirs = draft(plain);
    assert.equal(outcome(keySql(shop, theirs)), "none");
    assert.equal(outcome(keySql(plain, sent)), "none");
    assert.equal(outcome(keySql(shop, randomUUID())), "none", "a post that does not exist");
  });

  const inCity = (post, city) =>
    `update private.posts set city_id=${city ? `'${city}'` : "null"} where id='${post}';`;
  const ofType = (post, type) =>
    `update private.business_details set business_type=${type ? `'${type}'` : "null"} where post_id='${post}';`;
  const presents = (post, data, contacts = {}) =>
    `insert into private.post_presentations(post_id,data,contacts) values('${post}',${sqlJsonb(data)},${sqlJsonb(contacts)})
      on conflict(post_id) do update set data=excluded.data,contacts=excluded.contacts;`;
  const access = (premises, methods = ["visit"]) => ({
    category_details: { customer_access: { version: 2, methods, premises } },
  });

  await check("the approved city and a shop type, at every place that asks", () => {
    for (const [name, change] of [
      ["another city", (id) => inCity(id, otherCity)],
      ["no city", (id) => inCity(id, null)],
      ["a home business", (id) => ofType(id, "home_business")],
    ])
      assert.deepEqual(places([sent, waiting, edit, held].map(change).join(" ")), CLOSED, name);
    const only = (change) => attempt(change, submitSql(shop, sent));
    for (const type of [null, "home_business", "mobile_service", "online_only", "market_stall"])
      assert.equal(only(ofType(sent, type)), REFUSED, String(type));
    assert.equal(only(`delete from private.business_details where post_id='${sent}';`), REFUSED);
    for (const type of ["standalone_shop", "mall_store"])
      assert.equal(only(ofType(sent, type)).status, "pending_moderation", type);
  });

  await check(
    "every place where the post says how customers are served names the same shop",
    () => {
      const with_ = (data) => attempt(presents(sent, data), submitSql(shop, sent));
      for (const data of [
        {},
        { category_details: {} },
        { category_details: { customer_access: null } },
        access("standalone_shop"),
        access("standalone_shop", ["delivery", "visit"]),
        { business_details: { type: "standalone_shop" }, ...access("standalone_shop") },
      ])
        assert.equal(with_(data).status, "pending_moderation", JSON.stringify(data));
      for (const data of [
        access("home_business"),
        access("market_stall"),
        access("mall_store"),
        access("standalone_shop", ["travel"]),
        access("standalone_shop", []),
        { category_details: { customer_access: { methods: ["visit"] } } },
        { category_details: { customer_access: { premises: "standalone_shop" } } },
        { category_details: { customer_access: "standalone_shop" } },
        { business_details: { type: "home_business" } },
        { business_details: { type: "mobile_service" }, ...access("standalone_shop") },
      ])
        assert.equal(with_(data), REFUSED, JSON.stringify(data));
    }
  );

  await check("no phone number on the post but the checked one", () => {
    const contacts = (value) => attempt(presents(sent, {}, value), submitSql(shop, sent));
    for (const value of [
      {},
      { phone: null, whatsapp: "" },
      { phone: "+27830000001" },
      { phone: "083 000 0001", whatsapp: "27830000001", custom: ["call"] },
      { phone: "(083) 000-0001" },
    ])
      assert.equal(contacts(value).status, "pending_moderation", JSON.stringify(value));
    for (const value of [
      { phone: "0830000002" },
      { phone: "0830000002", custom: ["call"] },
      { phone: "+27830000001", whatsapp: "+27830000002" },
      { whatsapp: "0830000002", custom: ["whatsapp"] },
      { phone: "0113000001" },
      { phone: "12345" },
      { phone: "+44 20 7946 0000" },
      { phone: " " },
    ])
      assert.equal(contacts(value), REFUSED, JSON.stringify(value));
    // Hidden by the chosen contact methods is not enough: they can change.
    assert.equal(
      attempt(
        presents(
          sent,
          { category_details: { contact_methods: ["form"] } },
          { phone: "0830000002" }
        ),
        submitSql(shop, sent)
      ),
      REFUSED
    );
    for (const data of [
      { website: "https://wa.me/27830000002" },
      { social_links: { other: "https://api.whatsapp.com/send?phone=27830000002" } },
      { booking_url: "https://WA.LINK/abc" },
    ])
      assert.equal(
        attempt(presents(sent, data), submitSql(shop, sent)),
        REFUSED,
        JSON.stringify(data)
      );
    assert.equal(
      attempt(presents(sent, { website: "https://example.co.za" }), submitSql(shop, sent)).status,
      "pending_moderation"
    );
    const text = (column, value) =>
      attempt(
        `update private.posts set ${column}=${sqlLiteral(value)} where id='${sent}';`,
        submitSql(shop, sent)
      );
    for (const value of [
      "Call 083 000 0001 for an order at our shop",
      "Call +27 83 000 0001 for an order at our shop",
      "Open 08:00-17:00 since 1998, from R1 250 000 to R2 000 000",
      "Registration 2020/000001/07, shop 12, stand 0830000",
    ])
      assert.equal(text("description", value).status, "pending_moderation", value);
    for (const value of [
      "Call 0830000002 for an order at our shop",
      "Call 083-000-0002 for an order at our shop",
      "Call +27 (0)83 000 0002 for an order at our shop",
      "Call 0027 83 000 0002 for an order at our shop",
      "Call 27830000002 for an order at our shop",
      "Call 083\u00A0000\u00A00002 for an order at our shop",
      "Call 083 000 0001 or 083 000 0002 for an order",
      "Message us on wa.me/27830000001 for an order",
    ])
      assert.equal(text("description", value), REFUSED, value);
    assert.equal(text("title", "Corner Store 083 000 0002"), REFUSED);
  });

  await check("an edit: the copy and the post it edits must both meet every rule", () => {
    const wrong = {
      "another city": (id) => inCity(id, otherCity),
      "no city": (id) => inCity(id, null),
      "no type": (id) => ofType(id, null),
      "a home business": (id) => ofType(id, "home_business"),
      "another way to be served": (id) => presents(id, access("home_business")),
      "another number": (id) => presents(id, {}, { phone: "0830000002" }),
      "a typed number": (id) =>
        `update private.posts set description='Call 083 000 0002 for an order at our shop' where id='${id}';`,
      "another kind": (id) => `${MIXED} update private.posts set kind='listing' where id='${id}';`,
      "another area": (id) =>
        `${MIXED} update private.posts set area='tourism_events' where id='${id}';`,
      "someone else's": (id) => `update private.posts set owner_id='${plain.id}' where id='${id}';`,
    };
    assert.equal(outcome(keySql(shop, edit)), shopKey);
    for (const [name, change] of Object.entries(wrong)) {
      assert.equal(attempt(change(edit), keySql(shop, edit)), "none", `the copy: ${name}`);
      assert.equal(attempt(change(live), keySql(shop, edit)), "none", `the original: ${name}`);
      // The post itself is judged without its waiting copy.
      assert.equal(attempt(change(edit), keySql(shop, live)), shopKey, name);
    }
    for (const name of ["another city", "a home business", "another number"])
      for (const id of [edit, live])
        assert.equal(attempt(wrong[name](id), submitSql(shop, edit)), REFUSED, name);
    json(submitSql(shop, edit));
    editWaiting = edit;
    editLease = claim(editWaiting);
    for (const name of ["another city", "a home business", "another number"])
      for (const id of [editWaiting, live])
        assert.equal(attempt(wrong[name](id), approveSql(editWaiting, editLease)), REFUSED, name);
    assert.equal(attempt("", approveSql(editWaiting, editLease)).status, "merged");
  });

  await check("an accepted ID review comes first, for any post, whatever the approval says", () => {
    const fingerprint = both.fingerprint;
    const own = draft(both);
    const listing = draft(both, "listing", "market");
    for (const post of [null, own, listing, sent])
      assert.equal(outcome(keySql(both, post)), fingerprint);
    for (const change of [
      ...Object.values(RUNNING_OUT).map((c) => account(both, c)),
      ofType(own, null),
      inCity(own, otherCity),
      presents(own, access("home_business"), { phone: "0830000002" }),
    ]) {
      assert.equal(attempt(change, keySql(both, own)), fingerprint, change);
      assert.equal(attempt(change, submitSql(both, own)).status, "pending_moderation", change);
    }
    assert.equal(attempt("", submitSql(both, listing)).status, "pending_moderation");
    // Without the ID review only the approval counts, with all its rules.
    const ended = `update private.accepted_identity_facts set revoked_at=now() where owner_id='${both.id}';`;
    assert.notEqual(attempt(ended, keySql(both, own)), fingerprint);
    assert.notEqual(attempt(ended, keySql(both, own)), "none");
    assert.equal(attempt(ended, submitSql(both, listing)), REFUSED);
    assert.equal(attempt(`${ended} ${ofType(own, null)}`, submitSql(both, own)), REFUSED);
  });

  await check("both routes off: an approval opens nothing anywhere", () => {
    setMode("off");
    for (const [table, column] of [
      ["posting_route_settings", "mode"],
      ["posting_route_mode_events", "to_mode"],
    ])
      modeCheck(table, column, `${column} = 'off'`);
    fails("update private.posting_route_settings set mode='on';", "23514");
    for (const person of [shop, company]) {
      assert.equal(outcome(keySql(person, null)), "none");
      assert.deepEqual(outcome(readinessSql(person)), NOT_READY);
    }
    assert.equal(outcome(keySql(shop, sent)), "none");
    assert.equal(outcome(submitSql(shop, sent)), REFUSED);
    assert.equal(outcome(approveSql(waiting, waitingLease)), REFUSED);
    assert.equal(outcome(approveSql(editWaiting, editLease)), REFUSED);
    const offline = `update private.posts set status='paused' where id='${live}';`;
    q(`delete from private.posts where id='${editWaiting}';`);
    assert.equal(attempt(offline, actionSql(shop, live, "reactivate")), REFUSED);
    assert.equal(outcome(releaseSql(hold)).restored, false);
    assert.equal(row(held).status, "paused");
    assert.equal(outcome(keySql(both, null)), both.fingerprint);
    // A repeated run is safe with approvals present.
    const fingerprint = kit.fingerprint();
    applySteps(database, [kit.step]);
    assert.equal(kit.fingerprint(), fingerprint);
  });

  await check("the rollback refuses while route records exist and works without them", () => {
    const refuse = () => assert.match(fails(kit.rollbackSql, "55000"), /records exist/);
    const clear = (table) => q(`set vm.retention='on'; delete from private.${table};`);
    refuse(); // approvals
    q(`insert into private.posting_route_permission_events(permission_id,event,actor_id)
      select id,'granted','${governor.id}' from private.posting_route_permissions limit 1;`);
    refuse(); // approvals and their history
    // A history entry alone cannot exist: it names its approval.
    clear("posting_route_permission_events");
    clear("posting_route_permissions");
    q(`insert into private.posting_route_mode_events(route,to_mode,changed_by,reason)
      values('company','off','${admin.id}','${REASON}');`);
    refuse(); // a setting change only
    clear("posting_route_mode_events");
    modeCheck("posting_route_settings", "mode", "mode in ('off','on')");
    setMode("on", "company");
    refuse(); // an open route only
    setMode("off");
    modeCheck("posting_route_settings", "mode", "mode = 'off'");
    applySteps(database, [{ label: "rollback", sql: kit.rollbackSql }]);
    assert.match(kit.preflight()[0][1], NOT_APPLIED);
    for (const [signature, [reviewed]] of Object.entries(BODIES))
      assert.equal(functionBodyMd5(kit, signature), reviewed, signature);
    assert.deepEqual(settings(), settingsBefore);
    assert.deepEqual(others(), othersBefore);
    assert.deepEqual(everyone("rolled-back"), before);
  });

  const later = kit.steps.slice(kit.index);
  applySteps(database, later);
  await check("after this and every later update: no route is open and ID members post", () => {
    assert.equal(kit.count("private.posting_route_settings where mode<>'off'"), 0);
    const person = ready(world.reviewedId("gate-last", admin));
    assert.equal(outcome(submitSql(person, draft(person))).status, "pending_moderation");
    assert.equal(outcome(submitSql(plain, draft(plain))), REFUSED);
  });
});
