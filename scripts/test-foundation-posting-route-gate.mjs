#!/usr/bin/env node
// Behaviour checks for 20261231002500_posting_route_gate.sql: sending,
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
import { spawn } from "node:child_process";
import { REVIEWED_IDENTITY_SQL, applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  checkBodiesPreflightAndApply,
  fingerprintOf,
  functionBodyMd5,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20261231002500_posting_route_gate.sql";
const BASE = "20261226024500_posting_route_base.sql";
const LABEL = "posting route gate";
const KEY = "internal.posting_permission_key(uuid,uuid)";
const READY = "internal.assert_posting_verification_ready(uuid,boolean)";
const READINESS = "internal.get_owner_verification_readiness()";
const RELEASE = "internal.release_frontend_content_hold(uuid,integer,text)";
const IDENTITY = "internal.current_verified_identity(uuid)";
const MODE = "internal.posting_route_mode(text)";
const BODIES = {
  [KEY]: ["fc183bc653418c022105aee875f664b3", "ee441ba79668a66eaae5900c597001d9"],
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
/** Text that holds digits but no number to call. */
const HARMLESS = [
  "Open 0800-1700 (10 staff on duty)",
  "Open 0900-1700 24/7",
  "Open 0800-1300, 1400-1700 24/7",
  "Mon-Fri 08:00-13:00 14:00-17:00, Sat 08:00 \u2013 13:00",
  "Sale 01/02/2026 - 31/03/2026, since 2026-01-02 08:00",
  "R10.00, R150.00, R1 200.00, R60 000 000, R 650 000 000",
  "100% cotton, 50% off, 100+ happy buyers, packs of 100+ 2500 5000 10000",
  "Barcode 6001234567890, sizes 27 28 29 30 31 32",
  "Don't. Me and my team have a strong signal. Me too",
  "https://www.facebook.com/profile.php?id=100083000000212",
  "WhatsApp: 083 000 0001",
  "Sizes 8 10 12 14 16, 6 7 8 9 10 11 12",
  "Widths 600 750 900 mm, 72, 84, 96, 108 inches",
  "Tiles 600 600 300 300, battery 646 652 658",
  "Reg 2015/723456/07, 3 branches",
  "Reg 2015/062345/07 12 Main Street",
  "Reg 2015/062345/07 12 St George Street",
];

const SETUP = { update: UPDATE, label: "gate", title: "Posting route gate" };
await runTwoAdminUpdateCheck(SETUP, async ({ database, check, kit, world, admin }) => {
  const { q, json, fails, member, staff, run } = kit;
  // The world replaces the ID check with a stand-in; these checks need the real one.
  q(REVIEWED_IDENTITY_SQL);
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
  /** A claim that does not run out while a slow computer works through the checks. */
  const claim = (id) => {
    const lease = json(staff(governor, `select api.claim_queue_item('post','${id}');`));
    q(
      `update private.queue_claims set claim_expires_at=now()+interval '6 hours' where post_id='${id}';`
    );
    return lease;
  };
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
          READINESS,
          "grant execute on function %s to authenticated with grant option",
          "revoke grant option for execute on function %s from authenticated",
        ],
        [KEY, "alter function %s strict", "alter function %s called on null input"],
        [MODE, "alter function %s strict", "alter function %s called on null input"],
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

  /** One psql session that runs beside the others. */
  const beside = (sql) => {
    const child = spawn("docker", [
      "exec",
      "-i",
      database.name,
      "psql",
      "-X",
      "-q",
      "-v",
      "ON_ERROR_STOP=1",
      "-U",
      "postgres",
    ]);
    let output = "";
    for (const stream of [child.stdout, child.stderr])
      stream.on("data", (data) => (output += data));
    child.stdin.end(sql);
    return new Promise((resolve) => child.on("close", (status) => resolve({ status, output })));
  };
  /** Waits until that session stands at its pause. */
  const paused = async (seconds) => {
    for (let tries = 0; tries < 200; tries++) {
      if (
        q(`select count(*) from pg_stat_activity where wait_event='PgSleep'
          and query like '%pg_sleep(${seconds})%' and pid<>pg_backend_pid();`) === "1"
      )
        return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
    throw new Error("the other session did not reach its pause");
  };
  await check("a change to one of the functions at the same moment is never lost", async () => {
    const replacement = (signature) =>
      `${definition(signature).replace("AS $function$", "AS $function$ ")};`;
    // Paused between its check and its first replacement: the four are held.
    const parts = kit.step.sql.split("\nend$$;\n\nCREATE OR REPLACE");
    assert.equal(parts.length, 2);
    const held = beside(
      parts
        .join("\nend$$;\nselect pg_sleep(60.5);\nCREATE OR REPLACE")
        .replace(/commit;\s*$/, "rollback;")
    );
    await paused("60.5");
    for (const signature of Object.keys(BODIES))
      fails(`set lock_timeout='300ms'; ${replacement(signature)}`, "55P03");
    q(
      "select pg_terminate_backend(pid) from pg_stat_activity where wait_event='PgSleep' and query like '%pg_sleep(60.5)%' and pid<>pg_backend_pid();"
    );
    await held;
    // The other way round: the later body was there first.
    const live = definition(RELEASE);
    const other = beside(`begin; ${replacement(RELEASE)} select pg_sleep(4.5); commit;`);
    await paused("4.5");
    const refused = run(kit.step.sql);
    assert.notEqual(refused.status, 0);
    // The second message on a slow computer, when the other one has just finished.
    assert.match(refused.stderr, /tuple concurrently updated|is not the reviewed body/);
    assert.equal((await other).status, 0);
    assert.notEqual(functionBodyMd5(kit, RELEASE), BODIES[RELEASE][0]);
    assert.match(fails(kit.step.sql, "55000"), /is not the reviewed body/);
    q(`${live};`);
    assert.match(kit.preflight()[0][1], NOT_APPLIED);
  });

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
  const access = (premises, methods = ["visit"], more = {}) => ({
    category_details: { customer_access: { version: 2, methods, premises, ...more } },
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
        access("standalone_shop", ["visit", "delivery", "online"], {
          deliveryAreas: "Soweto, Sandton",
          nationwide: false,
          serviceAreas: " , ",
        }),
        { service_areas: null, delivery_options: ["in_store", "delivery", "collection"] },
      ])
        assert.equal(with_(data).status, "pending_moderation", JSON.stringify(data));
      for (const data of [
        access("home_business"),
        access("market_stall"),
        access("mall_store"),
        access("standalone_shop", ["travel"]),
        access("standalone_shop", ["visit", "travel"]),
        access("standalone_shop", ["visit", "delivery"], { nationwide: true }),
        access("standalone_shop", ["visit", "delivery"], { nationwide: "yes" }),
        access("standalone_shop", ["visit"], { serviceAreas: "Durban" }),
        access("standalone_shop", ["visit"], { serviceAreas: ["Durban"] }),
        { service_areas: { areas: ["Durban"] } },
        { service_areas: "Durban" },
        { delivery_options: ["delivery", "nationwide"] },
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
      ...HARMLESS,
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

  /** The post's description, or one of the other texts a visitor can read. */
  const TEXTS = {
    description: (value) =>
      `update private.posts set description=${sqlLiteral(value)} where id='${sent}';`,
    title: (value) => `update private.posts set title=${sqlLiteral(value)} where id='${sent}';`,
    "town label": (value) =>
      `update private.posts set locality_label=${sqlLiteral(value)} where id='${sent}';`,
    ...Object.fromEntries(
      Object.entries({
        "visitor notes": (value) => ({ business_details: { visitor_notes: value } }),
        "answering time": (value) => ({ business_details: { support_response_time: value } }),
        services: (value) => ({ services_offered: ["Repairs", value] }),
        address: (value) => ({ location_address: value }),
        town: (value) => ({ location_town: value }),
        "opening hours": (value) => ({ operating_hours: { Sat: value } }),
        venue: (value) => access("standalone_shop", ["visit"], { venue: value }),
        "delivery areas": (value) =>
          access("standalone_shop", ["visit", "delivery"], { deliveryAreas: value }),
        "category answer": (value) => ({ category_details: { brands_serviced: value } }),
        website: (value) => ({ website: `https://example.co.za/?call=${value}` }),
        "social link": (value) => ({ social_links: { other: `https://example.co.za/${value}` } }),
        "map link": (value) => ({ map_directions: `https://www.google.com/maps?q=${value}` }),
        "a later field": (value) => ({ synthetic_field: [{ note: [value] }] }),
      }).map(([name, data]) => [name, (value) => presents(sent, data(value))])
    ),
  };
  await check("a number in any text of the post: the checked one only", () => {
    for (const [name, change] of Object.entries(TEXTS))
      for (const [value, expected] of [
        ["0830000001", shopKey],
        ["0830000002", "none"],
      ])
        assert.equal(attempt(change(value), keySql(shop, sent)), expected, `${name}: ${value}`);
  });

  /** Many descriptions at once: which of them leave the post without a key. */
  const refusedTexts = (values) =>
    attempt(
      `create temp table refused(n integer); do $$ declare v text; i integer:=0; begin
        foreach v in array array[${values.map(sqlLiteral).join(",")}]::text[] loop i:=i+1;
          update private.posts set description=v where id='${sent}';
          if internal.posting_permission_key('${shop.id}','${sent}') is null then insert into refused values(i); end if;
        end loop; end$$;`,
      "select coalesce(jsonb_agg(n order by n),'[]') from refused;"
    ).map((n) => values[n - 1]);

  await check("a number is read however it is written; other text is left alone", () => {
    const styles = (last) => [
      `083.000.000${last}`,
      `083/000/000${last}`,
      `083\u2013000\u2013000${last}`,
      `083\u2009000\u2009000${last}`,
      `083\n000\n000${last}`,
      `083\t000\t000${last}`,
      `083\u200B000\u200B000${last}`,
      `083_000_000${last}`,
      `083, 000, 000${last}`,
      `083+000+000${last}`,
      `083 ~*~ 000 ~*~ 000${last}`,
      `083${" ".repeat(300)}000 000${last}`,
      `0 8 3 0 0 0 0 0 0 ${last}`,
      `\uFF10\uFF18\uFF13 \uFF10\uFF10\uFF10 \uFF10\uFF10\uFF10${last}`,
      `83 000 000${last}`,
      `27 83 000 000${last}`,
      `+27 (0)83 000 000${last}`,
      `0027 83 000 000${last}`,
      `083%20000%20000${last}`,
      `083%2520000%2520000${last}`,
      `%30%38%33 000 000${last}`,
      `%EF%BC%90830000${last === "1" ? "001" : "002"}`,
      `24/7 083 000 000${last}`,
    ];
    assert.deepEqual(refusedTexts(styles("1")), []);
    const refused = [
      ...styles("2"),
      "083 000 0001, 083 000 0002",
      "083 000 0001 083 000 0002",
      "0830000002%30",
      // Every mobile range, also without the 0 in front.
      ..."60 69 71 74 76 79 81 84"
        .split(" ")
        .flatMap((range) => [`${range}0000002`, `${range} 000 0002`, `${range} 000 00 02`]),
      "+44 20 7946 0000",
      "0044 20 7946 0000",
      "00 44 20 7946 0000",
      // The shape of opening hours or a date, but two digits too many.
      "0830-0000-02",
      "0830-0000 02",
      "0830-0000 0 2",
      "08:30-00:00:02",
      "06/11/2026 45",
      // A stock number with the shape of a phone number is read as one.
      "Part number 0123456789",
      "https://wa%2Eme/27830000001",
      "https://wa%252Eme/27830000001",
      "https://wa\u3002me/27830000001",
      "https://wa%E3%80%82me/27830000001",
      "https://wa\uFF0Eme/27830000001",
      "https://\uFF57\uFF41.me/27830000001",
      "https://wa.\u200Bme/27830000001",
      "https://t.me/other",
      "https://telegram.me/other",
      "https://signal.me/#p/+27830000001",
      "https://m.me/other",
      "https://discord.gg/other",
      "whatsapp://send?phone=27830000001",
    ];
    assert.deepEqual(refusedTexts(refused), refused);
    assert.deepEqual(refusedTexts(HARMLESS), []);
    // Map coordinates and the addresses of uploads are not numbers to call.
    const upload = "https://media.example.invalid/media/00000000-0000-0830-0000-02abcdefabcd";
    for (const data of [
      { map_directions: "https://www.google.com/maps/@-27.1234567,27.8654321,17z" },
      {
        map_directions:
          "https://www.google.com/maps/place/Shop/data=!4m6!3m5!1s0x1e950c68830000002:0x7100000023a!8m2!3d-26.1234567!4d28.8300002!16s%2Fg%2F11830000002",
      },
      { map_directions: "https://www.openstreetmap.org/node/830000002" },
      { map_directions: "https://maps.google.com/?cid=830000002" },
      { map_directions: "https://www.google.com/maps/place/?q=place_id:ChIJ0830000002" },
      { social_links: { facebook: "https://www.facebook.com/shop" } },
      { business_details: { type: "standalone_shop", mall_photos: [upload] } },
      { category_details: { venue_photos: [upload] } },
    ])
      assert.equal(attempt(presents(sent, data), keySql(shop, sent)), shopKey);
    // The name of a link is shown with it, and a map link may hold a search.
    for (const data of [
      { website: upload },
      { social_links: { "083 000 0002": "https://shop.example.invalid" } },
      { business_details: { type: "standalone_shop", extra: [{ "083 000 0002": true }] } },
      { map_directions: "https://www.google.com/maps/search/083.0000002" },
      { map_directions: "https://maps.google.com/?q=Broadway/0830000002" },
      { map_directions: "https://maps.google.com/?q=Placid=0830000002" },
      { map_directions: "https://maps.google.com/?q=0x0830000002" },
      { map_directions: "https://maps.google.com/?q=a/g/0830000002" },
      { map_directions: "https://www.google.com/maps/search/83+000+0002/@-27.1,27.8,17z" },
    ])
      assert.equal(attempt(presents(sent, data), keySql(shop, sent)), "none", JSON.stringify(data));
  });

  await check("odd data never raises an error, and the longest text stays quick", () => {
    for (const data of [
      { business_details: 5, category_details: [1, ["x"]], map_directions: { a: [null, true] } },
      { business_details: ["x"], category_details: "x", operating_hours: null, website: 7 },
      { service_areas: null, delivery_options: "delivery", services_offered: { a: {} } },
      { location_town: "%", location_address: "%zz %2 %f0%9f %00 %7f" },
    ])
      assert.equal(
        attempt(presents(sent, data), keySql(shop, sent)),
        shopKey,
        JSON.stringify(data)
      );
    // The longest text that is read, twice what a form can send, and as much as
    // the table holds; built to be slow to read.
    for (const [text, expected] of [
      ["left(repeat('083 000 0001 ',800),9997)", shopKey],
      ["repeat('83 000 0001 ',800)", shopKey],
      ["repeat('0 ',5000)", shopKey],
      ["repeat('+ ',5000)", shopKey],
      ["repeat('1/1/2026x ',1000)", shopKey],
      ["repeat('0800-1700'||repeat('.',50),160)", shopKey],
      ["'0'||repeat('.',9900)||'8'", shopKey],
      ["repeat('%25',3300)", shopKey],
      ["repeat('%25',21000)", "none"],
      ["repeat(U&'\\200B',21000)", shopKey],
      ["repeat('x',10000)", shopKey],
      ["repeat('x',10001)", "none"],
      ["repeat('083 000 0001 ',5000)", "none"],
      ["repeat('1/1/2026x ',6400)", "none"],
      ["repeat(U&'\\FDFA',21000)", "none"],
    ]) {
      const [key, ms] = attempt(
        `update private.posts set description=left(${text},5000) where id='${sent}';
         insert into private.post_presentations(post_id,data) values('${sent}',jsonb_build_object('location_address',${text}));
         create temp table timed as select clock_timestamp() as started,null::text as key;
         update timed set key=coalesce(internal.posting_permission_key('${shop.id}','${sent}'),'none');`,
        "select jsonb_build_array(key,extract(epoch from clock_timestamp()-started)*1000) from timed;"
      );
      assert.equal(key, expected, text);
      assert.ok(ms < 10_000, `${text}: ${ms} ms`);
    }
  });

  await check("a caller must own the post it asks about", () => {
    const ask = (person, post, staff = "false") =>
      member(
        person,
        `reset role; select internal.assert_posting_verification_ready('${post}',${staff}); select '"passed"';`
      );
    const theirs = draft(both);
    assert.equal(outcome(ask(shop, sent)), "passed");
    assert.equal(outcome(ask(both, theirs)), "passed");
    // Both owners may post; the caller is the wrong one.
    const notTheirs = "42501 caller cannot publish this post";
    assert.equal(outcome(ask(both, sent)), notTheirs);
    assert.equal(outcome(ask(shop, theirs)), notTheirs);
    assert.equal(outcome(ask(shop, randomUUID())), "22023 post unavailable");
  });

  await check("an edit: the copy must meet every rule, the original only the first ones", () => {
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
    const first = ["another city", "no city", "another kind", "another area", "someone else's"];
    const original = (name) => (first.includes(name) ? "none" : shopKey);
    for (const [name, change] of Object.entries(wrong)) {
      assert.equal(attempt(change(edit), keySql(shop, edit)), "none", `the copy: ${name}`);
      assert.equal(attempt(change(live), keySql(shop, edit)), original(name), `original: ${name}`);
      assert.equal(attempt(change(live), keySql(shop, live)), "none", `alone: ${name}`);
      // The post itself is judged without its waiting copy.
      assert.equal(attempt(change(edit), keySql(shop, live)), shopKey, name);
    }
    const typed = ["a typed number", "another number", "a home business"];
    for (const name of ["another city", ...typed])
      assert.equal(attempt(wrong[name](edit), submitSql(shop, edit)), REFUSED, name);
    assert.equal(attempt(wrong["another city"](live), submitSql(shop, edit)), REFUSED);
    for (const name of typed)
      assert.equal(
        attempt(wrong[name](live), submitSql(shop, edit)).status,
        "pending_moderation",
        name
      );
    json(submitSql(shop, edit));
    editWaiting = edit;
    editLease = claim(editWaiting);
    // Approval reads the copy again, and the post once the copy is applied:
    // an edit can take a number away but never bring one in.
    const approval = approveSql(editWaiting, editLease);
    for (const name of ["another city", ...typed])
      assert.equal(attempt(wrong[name](editWaiting), approval), REFUSED, name);
    assert.equal(attempt(wrong["another city"](live), approval), REFUSED);
    for (const name of ["a typed number", "another number"])
      assert.equal(
        attempt(`${wrong[name](live)} ${presents(editWaiting, {})}`, approval).status,
        "merged",
        name
      );
    assert.equal(attempt("", approval).status, "merged");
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
      presents(own, { business_details: 5, category_details: [1], website: "https://wa.me/1" }),
      `update private.posts set description='Call 083 000 0002' where id='${own}';`,
    ]) {
      assert.equal(attempt(change, keySql(both, own)), fingerprint, change);
      assert.equal(attempt(change, submitSql(both, own)).status, "pending_moderation", change);
    }
    assert.equal(attempt("", submitSql(both, listing)).status, "pending_moderation");
    // Nothing after the ID review is evaluated: here every other rule would stop.
    const stops = `create or replace function internal.posting_route_mode(p_route text) returns text
      language plpgsql stable set search_path to 'pg_catalog' as $$ begin raise exception 'evaluated'; end $$;`;
    assert.equal(attempt(stops, keySql(both, own)), fingerprint);
    assert.match(attempt(stops, keySql(shop, sent)), /evaluated/);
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
    // A later update may change a setting or grant and leave the body alone.
    for (const [signature, damage, repair] of [
      [
        READINESS,
        "revoke execute on function %s from authenticated",
        "grant execute on function %s to authenticated",
      ],
      [KEY, "alter function %s strict", "alter function %s called on null input"],
      [RELEASE, "alter function %s security invoker", "alter function %s security definer"],
    ]) {
      q(`${damage.replace("%s", signature)};`);
      assert.match(fails(kit.rollbackSql, "55000"), /the settings or grants of .* were changed/);
      q(`${repair.replace("%s", signature)};`);
    }
    applySteps(database, [{ label: "rollback", sql: kit.rollbackSql }]);
    assert.match(kit.preflight()[0][1], NOT_APPLIED);
    for (const [signature, [reviewed]] of Object.entries(BODIES))
      assert.equal(functionBodyMd5(kit, signature), reviewed, signature);
    assert.deepEqual(settings(), settingsBefore);
    assert.deepEqual(others(), othersBefore);
    assert.deepEqual(everyone("rolled-back"), before);
  });

  const CLOSED_CHECKS = {
    posting_route_mode_events_to_mode_check: "CHECK ((to_mode = 'off'::text))",
    posting_route_settings_mode_check: "CHECK ((mode = 'off'::text))",
  };
  const later = kit.steps.slice(kit.index);
  applySteps(database, later);
  await check("after this and every later update: no route is open and ID members post", () => {
    assert.equal(kit.count("private.posting_route_settings where mode<>'off'"), 0);
    // An update that opens a route changes this on purpose, with its own review.
    assert.deepEqual(
      json(`select jsonb_object_agg(c.conname,pg_get_constraintdef(c.oid)) from pg_constraint c
        where c.contype='c' and c.convalidated and c.conrelid in('private.posting_route_settings'::regclass,
          'private.posting_route_mode_events'::regclass) and c.conname in(${Object.keys(
            CLOSED_CHECKS
          )
            .map(sqlLiteral)
            .join(",")});`),
      CLOSED_CHECKS
    );
    for (const mode of ["existing_only", "on"])
      for (const route of ["shop_visit", "company"]) {
        fails(
          `insert into private.posting_route_settings(route,mode) values('${route}','${mode}')
            on conflict(route) do update set mode=excluded.mode;`,
          "23514"
        );
        assert.notEqual(
          run(
            staff(
              admin,
              `select api.set_posting_route_mode('${route}','${mode}','Synthetic setting reason');`
            )
          ).status,
          0,
          `${route} ${mode}`
        );
      }
    assert.equal(kit.count("private.posting_route_settings where mode<>'off'"), 0);
    const person = ready(world.reviewedId("gate-last", admin));
    assert.equal(outcome(submitSql(person, draft(person))).status, "pending_moderation");
    assert.equal(outcome(submitSql(plain, draft(plain))), REFUSED);
  });
});
