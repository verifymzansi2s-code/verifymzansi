// Shared setup of the shop visit checks: staff with a reviewed ID of their own,
// shop owners without one, and the steps of a visit as the person would call
// them. Everything is synthetic and only ever runs in the throwaway database.
import assert from "node:assert/strict";
import { REVIEWED_IDENTITY_SQL } from "./foundation-sql-lint.mjs";
import { fingerprintOf } from "./foundation-staff-payment-world.mjs";

/** The real ID rule instead of the stand-in, and both admins reviewed by it. */
export function useReviewedIdentity({ q }, admin, admin2) {
  q(REVIEWED_IDENTITY_SQL);
  for (const [person, by, label] of [
    [admin, admin2, "route-steps-admin"],
    [admin2, admin, "route-steps-admin2"],
  ])
    q(`set session_replication_role=replica;
    delete from private.accepted_identity_facts where owner_id='${person.id}';
    delete from private.verification_phone_proofs where owner_id='${person.id}';
    delete from private.verification_localities where owner_id='${person.id}';
    set session_replication_role=origin;
    select vmtest.reviewed('${person.id}','${by.id}','${fingerprintOf(label)}');`);
}

/** Lets the throwaway database store the settings that later updates allow. */
export const OPEN_SHOP_VISITS = `alter table private.posting_route_settings drop constraint posting_route_settings_mode_check;
    alter table private.posting_route_settings add constraint posting_route_settings_mode_check check (mode in ('off','existing_only','on'));
    insert into private.posting_route_settings(route,mode) values('shop_visit','on') on conflict(route) do update set mode='on';`;

/** Back to what this update allows, for the check of its rollback. */
export const CLOSE_SHOP_VISITS = `update private.posting_route_settings set mode='off';
      alter table private.posting_route_settings drop constraint posting_route_settings_mode_check;
      alter table private.posting_route_settings add constraint posting_route_settings_mode_check check (mode = 'off');`;

/**
 * The new commands have no grant, and neither a repeated run nor the rollback
 * accepts a database somebody changed afterwards.
 */
export async function checkFreshCommands(kit, check, { fresh, applied, damage }) {
  const { q, fails } = kit;
  await check("nobody can call the new commands", () => {
    for (const role of ["anon", "authenticated", "service_role"])
      for (const f of fresh)
        assert.equal(q(`select has_function_privilege('${role}','${f}','execute');`), "f");
  });
  await check("a repeated run and the rollback refuse a later change", () => {
    const granted = [
      `grant execute on function ${fresh[0]} to anon;`,
      `revoke execute on function ${fresh[0]} from anon;`,
    ];
    for (const [change, repair] of [granted, damage]) {
      q(change);
      assert.match(kit.preflight()[0][1], /unexpected state/);
      for (const sql of [kit.step.sql, kit.rollbackSql]) fails(sql, "55000");
      q(repair);
      assert.match(kit.preflight()[0][1], applied);
    }
  });
}

export function shopVisitWorld(kit, world, admin, admin2) {
  const { q, json, staff, service } = kit;
  const reviewer = (label, role) => {
    const p = world.staffUser(label, role);
    q(`select vmtest.reviewed('${p.id}','${admin.id}','${fingerprintOf(label)}');`);
    return p;
  };
  const visitor = reviewer("steps-visitor", "moderator"),
    visitor2 = reviewer("steps-visitor2", "moderator");
  const inside = (p, sql) => staff(p, sql).replace("set role authenticated;", "set role postgres;");
  const refuses = (sql, message) => {
    const r = kit.run(sql);
    assert.notEqual(r.status, 0, `accepted: ${sql.slice(-200)}`);
    assert.match(r.stderr, message);
  };
  const call = (p, sql) => json(inside(p, `select internal.${sql};`));
  const no = (p, sql, message) => refuses(inside(p, `select internal.${sql};`), message);
  const server = (sql) => json(`select internal.${sql};`);
  const CHANGED = /PT409.*(changed|not now|new code)/s,
    NOT_FOUND = /PT404/,
    STAFF = /42501.*another staff/s;
  let n = 0;
  const hex = () => (++n).toString(16).padStart(64, "0");
  q(`insert into private.visit_cities(city_id) values('gp_johannesburg') on conflict do nothing;`);
  const owner = (label) => {
    const p = { ...world.user(label), phone: `+2783${String(++n).padStart(7, "0")}` };
    q(`set session_replication_role=replica;
      insert into private.verification_phone_proofs(owner_id,challenge_id,phone) values('${p.id}',gen_random_uuid(),'${p.phone}');
      insert into private.verification_localities(owner_id,province_id,city_id) values('${p.id}','gp','gp_johannesburg');
      insert into auth.mfa_factors(user_id,factor_type,status) values('${p.id}','totp','verified');
      update auth.sessions set aal='aal2' where user_id='${p.id}';`);
    for (const s of [admin, admin2, visitor, visitor2])
      call(s, `record_posting_route_staff_answer('${p.id}',true)`);
    return p;
  };
  const row = (v) =>
    json(`select to_jsonb(c) from private.posting_route_cases c where id='${v.id}';`);
  const ver = (v) => row(v).version;
  const slots = (count) =>
    q(`select h from generate_series(date_trunc('hour',now())+interval '24 hours',now()+interval '13 days',interval '1 hour') h
    where extract(hour from h at time zone 'Africa/Johannesburg') between 10 and 16 and extract(isodow from h at time zone 'Africa/Johannesburg')<7
    and not internal.is_sa_public_holiday((h at time zone 'Africa/Johannesburg')::date) order by h limit ${count};`).split(
      "\n"
    );
  const hours = slots(40);
  let h = 0;
  const nextHour = () => hours[h++];
  const invited = (label) => {
    const o = owner(label);
    return { o, id: call(admin, `invite_posting_route_visit('${o.id}')`).case_id };
  };
  const save = (v, name = "Synthetic Corner Store", place = "12 Example Street") =>
    call(
      v.o,
      `save_posting_route_visit_details('${v.id}',${ver(v)},'${name}','${place}','standalone_shop')`
    );
  const book = (v, at = hours[h++]) => {
    v.at = at;
    return call(v.o, `book_posting_route_visit('${v.id}',${ver(v)},'${at}','visit-v1')`);
  };
  const choose = (v, who = visitor, by = admin) =>
    call(by, `choose_posting_route_visitor('${v.id}',${ver(v)},'${who.id}')`);
  const booked = (label) => {
    const v = invited(label);
    save(v);
    book(v);
    choose(v);
    return v;
  };
  /** The visit hour is now. */
  const now = (v) =>
    q(
      `set session_replication_role=replica;update private.posting_route_cases set visit_at=date_trunc('hour',now()) where id='${v.id}';`
    );
  const show = (v) => {
    v.digest = hex();
    const shown = call(
      v.o,
      `show_posting_route_code('${v.id}',${ver(v)},'${row(v).visitor_id}','${v.digest}')`
    );
    v.code = shown.code_id;
    return shown;
  };
  const scan = (v, digest = v.digest, who = visitor) =>
    call(who, `use_posting_route_code('${v.id}',${ver(v)},'${digest}')`);
  const entry = (v, who, print, version = ver(v)) =>
    `record_posting_route_id_entry('${v.id}',${version},'${v.code}','${who.id}','${who.session}','${print}')`;
  const type = (v, who, print = fingerprintOf(v.id)) => server(entry(v, who, print)).status;
  const matched = (label) => {
    const v = booked(label);
    now(v);
    show(v);
    assert.equal(scan(v).status, "used");
    assert.equal(type(v, v.o), "waiting");
    assert.equal(type(v, visitor), "same");
    return v;
  };
  const photoSql = (v, shown, digest = hex()) =>
    `reserve_posting_route_photo('${v.id}','${digest}','image/jpeg',${shown},-26.2,28.0)`;
  const photo = (v, shown = false, who = visitor) => {
    const digest = hex(),
      a = call(who, photoSql(v, shown, digest)).artifact_id;
    json(service(`select api.complete_evidence_upload('${a}','${hex()}','${digest}',1000);`));
    return a;
  };
  const REPORT = {
    name: "Synthetic Person",
    same_person: true,
    word_visible: true,
    no_id_in_photos: true,
    control: "lease",
    premises: "standalone_shop",
    notes: "All in order",
  };
  const reportSql = (v, change = {}) =>
    `report_posting_route_visit('${v.id}',${ver(v)},'${JSON.stringify({ ...REPORT, ...change })}')`;
  const events = (v) =>
    q(
      `select string_agg(event,',' order by created_at,id) from private.posting_route_case_events where case_id='${v.id}';`
    );

  return {
    reviewer,
    visitor,
    visitor2,
    inside,
    refuses,
    call,
    no,
    server,
    CHANGED,
    NOT_FOUND,
    STAFF,
    hex,
    owner,
    row,
    ver,
    slots,
    hours,
    invited,
    save,
    book,
    choose,
    booked,
    now,
    show,
    scan,
    entry,
    type,
    matched,
    photoSql,
    photo,
    reportSql,
    events,
    REPORT,
    nextHour,
  };
}

/** vmtest.live_post: a shown shop post of an account, in a running slot. */
export function createLivePosts({ q }) {
  q(`create function vmtest.live_post(p_owner uuid,p_staff uuid) returns uuid language plpgsql as $$
    declare pid uuid:=vmtest.post(p_owner,'business','business'); cover uuid:=gen_random_uuid(); slot uuid:=gen_random_uuid(); begin
      perform set_config('session_replication_role','replica',true);
      insert into private.media_objects(id,owner_id,kind,object_key,declared_bytes,size_bytes,sha256,mime,width,height,state)
        values(cover,p_owner,'image','media/'||cover,1024,1024,encode(sha256(convert_to(cover::text,'UTF8')),'hex'),'image/jpeg',800,600,'ready');
      insert into private.post_media(post_id,object_id,purpose,position) values(pid,cover,'cover',0);
      update private.business_details set business_type='standalone_shop' where post_id=pid;
      update private.posts set city_id='gp_johannesburg' where id=pid;
      insert into private.entitlements(id,owner_id,source,granted_by,slot_capacity,max_photos,max_videos,starts_at,ends_at)
        values(slot,p_owner,'staff_grant',p_staff,1,10,1,now()-interval '1 day',now()+interval '20 days');
      insert into private.post_activations(post_id,entitlement_id,owner_id) values(pid,slot,p_owner);
      update private.posts set status='live',published_at=now(),submitted_at=now(),visible_until=now()+interval '20 days' where id=pid;
      insert into private.frontend_post_approval_snapshots(post_id,digest,approved_at) values(pid,internal.frontend_post_approval_digest(pid),now());
      insert into private.posting_terms_acceptances(owner_id,version,document_hash) select p_owner,v.version,v.document_hash
        from private.posting_terms_current c join private.posting_terms_versions v using(version) where c.singleton on conflict do nothing;
      perform set_config('session_replication_role','origin',true);
      perform internal.write_post_projection(pid);
      return pid;
    end$$;`);
}

/** The steps after the report: the photo, both calls and the approval. */
export function shopApprovalWorld(kit, w, admin) {
  const { q, json } = kit;
  const { visitor, call, ver, matched, photo, reportSql } = w;
  let street = 0;
  /** A reported visit; the calls come next. The visit was yesterday. */
  const visited = (label) => {
    const v = matched(label);
    v.photos = [true, false, false].map((shown) => photo(v, shown));
    call(visitor, reportSql(v));
    q(`set session_replication_role=replica;update private.posting_route_cases set visit_at=visit_at-interval '1 day',
      details=details||jsonb_build_object('address','${++street} Approval Street') where id='${v.id}';`);
    return v;
  };
  const view = (v, by = admin, photoId = v.photos[0]) =>
    call(by, `view_posting_route_photo('${v.id}','${photoId}')`);
  const callSql = (
    v,
    kind,
    ok = true,
    source = kind === "number" ? "'Website of the shop'" : "null"
  ) => `record_posting_route_call('${v.id}',${ver(v)},'${kind}',${ok},${source})`;
  const called = (label) => {
    const v = visited(label);
    call(admin, callSql(v, "number"));
    view(v);
    call(admin, callSql(v, "video"));
    return v;
  };
  const approveSql = (v) => `approve_posting_route_visit('${v.id}',${ver(v)})`;
  const approve = (v, by = admin) => call(by, approveSql(v)).permission_id;
  const permission = (v) =>
    json(
      `select coalesce((select to_jsonb(r) from private.posting_route_permissions r where r.owner_id='${v.o.id}'),'null'::jsonb);`
    );
  /** Whether visitors can see a post: both lists the site reads. */
  const shown = (id) =>
    q(
      `select exists(select 1 from private.public_eligible_posts x where x.id='${id}') and exists(select 1 from private.post_search_documents d where d.post_id='${id}' and d.is_visible);`
    );
  return { visited, view, callSql, called, approveSql, approve, permission, shown };
}
