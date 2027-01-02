#!/usr/bin/env node
// Behaviour checks for 20270102150000_shop_visit_steps.sql: a shop visit from the
// invitation to the report. The commands have no grant; the checks call them as
// the person would once a later update gives them a door, and open the route only
// in this throwaway database.
//
// Replays database/foundation (prelude, candidate.sql, every update before this
// one) into the throwaway, network-less Postgres 17 container of the SQL lint
// gate.
//
//   node --import tsx scripts/test-foundation-shop-visit-steps.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { REVIEWED_IDENTITY_SQL } from "./lib/foundation-sql-lint.mjs";
import {
  checkBodiesPreflightAndApply,
  fingerprintOf,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";

const UPDATE = "20270102150000_shop_visit_steps.sql";
const LABEL = "shop visit steps";
const FRESH = [
  "internal.posting_route_text(text,integer,integer)",
  "internal.lock_posting_route_case(uuid,integer)",
  "internal.assert_posting_route_visit_open(boolean)",
  "internal.join_posting_route_case(uuid,uuid,uuid,text)",
  "internal.posting_route_visitors(uuid,uuid,timestamp with time zone)",
  "internal.void_posting_route_visit(uuid)",
  "internal.invite_posting_route_visit(uuid)",
  "internal.save_posting_route_visit_details(uuid,integer,text,text,text)",
  "internal.book_posting_route_visit(uuid,integer,timestamp with time zone,text)",
  "internal.choose_posting_route_visitor(uuid,integer,uuid)",
  "internal.show_posting_route_code(uuid,integer,uuid,text)",
  "internal.use_posting_route_code(uuid,integer,text)",
  "internal.record_posting_route_id_entry(uuid,uuid,uuid,text)",
  "internal.posting_route_visit_in_hand(uuid)",
  "internal.reserve_posting_route_photo(uuid,text,text,boolean,numeric,numeric)",
  "internal.remove_posting_route_photo(uuid,uuid)",
  "internal.report_posting_route_visit(uuid,integer,jsonb)",
  "internal.refuse_posting_route_visit(uuid,text)",
  "internal.cancel_posting_route_visit(uuid)",
  "internal.end_posting_route_visit(uuid,text)",
];
const NOT_APPLIED = /^shop visit steps: update not applied; approvals: 0; open routes: 0$/;
const APPLIED = /^shop visit steps: already applied; approvals: 0; open routes: 0$/;

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "shop-visit-steps", title: "Shop visit steps" },
  async ({ database, check, kit, world, admin, admin2 }) => {
    const { q, json, staff, service, fails } = kit;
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
    await checkBodiesPreflightAndApply(kit, database, check, {
      label: LABEL,
      bodies: {},
      notApplied: NOT_APPLIED,
      applied: APPLIED,
      rows: 2,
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
          "alter table private.posting_route_cases add column extra text;",
          "alter table private.posting_route_cases drop column extra;",
        ],
      ]) {
        q(damage);
        assert.match(kit.preflight()[0][1], /unexpected state/);
        for (const sql of [kit.step.sql, kit.rollbackSql]) fails(sql, "55000");
        q(repair);
        assert.match(kit.preflight()[0][1], APPLIED);
      }
    });
    const reviewer = (label, role) => {
      const p = world.staffUser(label, role);
      q(`select vmtest.reviewed('${p.id}','${admin.id}','${fingerprintOf(label)}');`);
      return p;
    };
    const visitor = reviewer("steps-visitor", "moderator"),
      visitor2 = reviewer("steps-visitor2", "moderator");
    const inside = (p, sql) =>
      staff(p, sql).replace("set role authenticated;", "set role postgres;");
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
    q(
      `insert into private.visit_cities(city_id) values('gp_johannesburg') on conflict do nothing;`
    );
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
      return call(
        v.o,
        `show_posting_route_code('${v.id}',${ver(v)},'${row(v).visitor_id}','${v.digest}')`
      );
    };
    const scan = (v, digest = v.digest, who = visitor) =>
      call(who, `use_posting_route_code('${v.id}',${ver(v)},'${digest}')`);
    const entry = (v, who, print) =>
      `record_posting_route_id_entry('${v.id}','${who.id}','${who.session}','${print}')`;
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
    const photo = (v, shown = false) => {
      const digest = hex(),
        a = call(visitor, photoSql(v, shown, digest)).artifact_id;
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

    await check("with the route off nothing starts; ending works", () => {
      const o = owner("steps-off");
      no(admin, `invite_posting_route_visit('${o.id}')`, /posting_route_not_ready/);
    });
    q(`alter table private.posting_route_settings drop constraint posting_route_settings_mode_check;
    alter table private.posting_route_settings add constraint posting_route_settings_mode_check check (mode in ('off','existing_only','on'));
    insert into private.posting_route_settings(route,mode) values('shop_visit','on') on conflict(route) do update set mode='on';`);
    await check("a whole visit", () => {
      const v = matched("steps-whole");
      assert.match(row(v).visit_word, /^[A-Z]+ \d{4}$/);
      for (const shown of [true, false, false]) photo(v, shown);
      assert.equal(call(visitor, reportSql(v)).state, "visited");
      const r = row(v);
      assert.equal(r.confirmed_name, "Synthetic Person");
      assert.equal(r.identity_hmac, fingerprintOf(v.id));
      assert.deepEqual(
        [r.details.phone, r.details.city_id, r.report.photo_without_place],
        [v.o.phone, "gp_johannesburg", false]
      );
      assert.equal(
        q(`select count(*) from private.posting_route_case_codes where case_id='${v.id}'`),
        "0"
      );
      assert.match(events(v), /^invited,details_saved,booked,visitor_chosen,/);
      no(visitor, reportSql(v), CHANGED);
      no(v.o, `book_posting_route_visit('${v.id}',${ver(v)},'${hours[30]}','visit-v1')`, CHANGED);
    });
    await check("who may be invited, and by whom", () => {
      const o = owner("steps-who");
      no(visitor, `invite_posting_route_visit('${o.id}')`, /42501/);
      no(admin, `invite_posting_route_visit('${admin.id}')`, /22023/);
      no(admin, `invite_posting_route_visit('${visitor.id}')`, /42501|posting_route_not_ready/);
      const id = call(admin, `invite_posting_route_visit('${o.id}')`).case_id;
      no(admin, `invite_posting_route_visit('${o.id}')`, /posting_route_visit_open/);
      call(o, `cancel_posting_route_visit('${id}')`);
      assert.ok(call(admin, `invite_posting_route_visit('${o.id}')`).case_id);
      for (const [label, sql] of [
        ["factor", (p) => `delete from auth.mfa_factors where user_id='${p.id}'`],
        [
          "phone",
          (p) =>
            `update private.verification_phone_proofs set revoked_at=now() where owner_id='${p.id}'`,
        ],
        [
          "town",
          (p) =>
            `update private.verification_localities set city_id=(select id from private.cities where province_id='gp' and id<>'gp_johannesburg' limit 1) where owner_id='${p.id}'`,
        ],
      ]) {
        const p = owner(`steps-no-${label}`);
        q(`set session_replication_role=replica;${sql(p)};`);
        no(admin, `invite_posting_route_visit('${p.id}')`, /posting_route_not_ready/);
      }
      const has = owner("steps-has-id");
      q(
        `set session_replication_role=replica;delete from private.verification_phone_proofs where owner_id='${has.id}';delete from private.verification_localities where owner_id='${has.id}';set session_replication_role=origin;select vmtest.reviewed('${has.id}','${admin.id}','${fingerprintOf("steps-has-id")}');`
      );
      no(admin, `invite_posting_route_visit('${has.id}')`, /posting_route_not_ready|42501/);
    });
    await check("only the owner writes and books; what is booked stays", () => {
      const v = invited("steps-draft"),
        other = owner("steps-stranger");
      no(
        other,
        `save_posting_route_visit_details('${v.id}',1,'Shop','12 Road Street','mall_store')`,
        NOT_FOUND
      );
      no(other, `cancel_posting_route_visit('${v.id}')`, NOT_FOUND);
      no(v.o, `book_posting_route_visit('${v.id}',1,'${hours[30]}','visit-v1')`, CHANGED);
      for (const bad of [
        "'Shop 800101 5009 087','12 Example Street','mall_store'",
        "'Shop','8001015009087 Street','mall_store'",
        "'Shop','12 Example Street','home_based'",
      ])
        no(v.o, `save_posting_route_visit_details('${v.id}',1,${bad})`, /22023/);
      save(v);
      no(
        v.o,
        `save_posting_route_visit_details('${v.id}',1,'Shop','12 Example Street','mall_store')`,
        CHANGED
      );
      no(v.o, `book_posting_route_visit('${v.id}',${ver(v)},'${hours[30]}',null)`, /22023/);
      no(
        v.o,
        `book_posting_route_visit('${v.id}',${ver(v)},now()+interval '20 days','visit-v1')`,
        /22023/
      );
      book(v);
      no(
        v.o,
        `save_posting_route_visit_details('${v.id}',${ver(v)},'Other','13 Example Street','mall_store')`,
        CHANGED
      );
    });
    await check("nobody is on both sides", () => {
      const v = invited("steps-sides");
      save(v);
      book(v);
      no(admin, `choose_posting_route_visitor('${v.id}',${ver(v)},'${admin.id}')`, STAFF);
      no(admin2, `choose_posting_route_visitor('${v.id}',${ver(v)},'${admin.id}')`, STAFF);
      no(visitor, `choose_posting_route_visitor('${v.id}',${ver(v)},'${visitor.id}')`, /42501/);
      choose(v, admin2);
      no(admin2, `choose_posting_route_visitor('${v.id}',${ver(v)},'${visitor.id}')`, STAFF);
      choose(v, visitor);
      no(admin2, `choose_posting_route_visitor('${v.id}',${ver(v)},'${visitor.id}')`, STAFF);
      call(visitor2, `record_posting_route_staff_answer('${v.o.id}',false)`);
      no(admin, `choose_posting_route_visitor('${v.id}',${ver(v)},'${visitor2.id}')`, STAFF);
    });
    await check("one visitor, one place at a time", () => {
      const v = booked("steps-hour"),
        w = invited("steps-hour2");
      save(w);
      book(w, v.at);
      no(
        admin,
        `choose_posting_route_visitor('${w.id}',${ver(w)},'${visitor.id}')`,
        /posting_route_hour_taken/
      );
      choose(w, visitor2);
    });
    await check("the code: newest, once, this visitor, this hour, five tries", () => {
      const v = booked("steps-code");
      no(v.o, `show_posting_route_code('${v.id}',${ver(v)},'${visitor.id}','${hex()}')`, CHANGED);
      now(v);
      no(v.o, `show_posting_route_code('${v.id}',${ver(v)},'${visitor2.id}','${hex()}')`, CHANGED);
      show(v);
      const first = v.digest;
      show(v);
      no(visitor2, `use_posting_route_code('${v.id}',${ver(v)},'${v.digest}')`, NOT_FOUND);
      assert.equal(scan(v, first).status, "refused");
      assert.equal(scan(v).status, "used");
      assert.equal(scan(v).status, "refused");
      for (let i = 0; i < 3; i++) {
        show(v);
        assert.equal(scan(v, hex()).status, "refused");
      }
      show(v);
      assert.equal(scan(v).status, "stopped");
    });
    await check("both type the same number, from the phones that showed and scanned", () => {
      const v = booked("steps-type");
      now(v);
      show(v);
      const a = fingerprintOf("a"),
        b = fingerprintOf("b");
      refuses(`select internal.${entry(v, v.o, a)};`, CHANGED);
      scan(v);
      refuses(`select internal.${entry(v, { ...v.o, session: randomUUID() }, a)};`, CHANGED);
      refuses(`select internal.${entry(v, visitor2, a)};`, NOT_FOUND);
      refuses(`select internal.${entry(v, v.o, "8001015009087")};`, /22023/);
      no(visitor, photoSql(v, true), CHANGED);
      for (let i = 0; i < 3; i++) {
        assert.equal(type(v, v.o, a), "waiting");
        assert.equal(type(v, visitor, b), "different");
        show(v);
        scan(v);
      }
      assert.equal(type(v, v.o, a), "stopped");
      assert.equal(row(v).identity_hmac, null);
      assert.equal(
        q(`select count(*) from private.posting_route_case_entries where case_id='${v.id}'`),
        "0"
      );
    });
    await check("five different numbers a day stop the account, also in a new visit", () => {
      const v = booked("steps-day");
      now(v);
      show(v);
      scan(v);
      q(
        `insert into private.posting_route_case_events(case_id,event,actor_id,created_at) select '${v.id}','id_mismatch','${v.o.id}',date_trunc('hour',now())-interval '1 hour' from generate_series(1,5);`
      );
      assert.equal(type(v, v.o), "stopped");
    });
    await check("another hour or visitor starts the visit again", () => {
      const v = booked("steps-again");
      now(v);
      show(v);
      scan(v);
      type(v, v.o);
      book(v);
      const r = row(v);
      assert.deepEqual([r.visitor_id, r.visit_word, r.identity_hmac], [null, null, null]);
      assert.equal(
        q(
          `select (select count(*) from private.posting_route_case_codes where case_id='${v.id}')+(select count(*) from private.posting_route_case_entries where case_id='${v.id}')`
        ),
        "0"
      );
      choose(v);
      now(v);
      show(v);
      q(
        `set session_replication_role=replica;update private.posting_route_cases set visit_at=date_trunc('hour',now())+interval '2 days' where id='${v.id}';`
      );
      for (let i = 0; i < 2; i++) {
        book(v);
      }
      no(v.o, `book_posting_route_visit('${v.id}',${ver(v)},'${hours[30]}','visit-v1')`, /PT429/);
    });
    await check("the report needs three stored photos, one with the owner", () => {
      const v = matched("steps-photos");
      photo(v);
      photo(v);
      const extra = photo(v);
      no(visitor, reportSql(v), /posting_route_photos/);
      call(visitor, `remove_posting_route_photo('${v.id}','${extra}')`);
      photo(v, true);
      no(visitor2, photoSql(v, true), NOT_FOUND);
      for (const change of [
        { same_person: false },
        { word_visible: false },
        { no_id_in_photos: false },
        { control: "said so" },
        { notes: "ID 8001015009087" },
        { extra: 1 },
      ])
        no(visitor, reportSql(v, change), /22023/);
      no(visitor, reportSql(v, { premises: "mall_store" }), CHANGED);
      assert.equal(call(visitor, reportSql(v)).state, "visited");
      assert.equal(
        q(`select retain_until<=now() from private.evidence_artifacts where id='${extra}'`),
        "t"
      );
    });
    await check("a refusal is final; staff and owner can end a visit when the route is off", () => {
      const v = matched("steps-refuse");
      call(visitor, `refuse_posting_route_visit('${v.id}','not_the_person')`);
      assert.deepEqual([row(v).state, row(v).end_code], ["refused", "visitor_not_the_person"]);
      no(admin, `choose_posting_route_visitor('${v.id}',${ver(v)},'${visitor2.id}')`, CHANGED);
      const w = booked("steps-off-end"),
        x = booked("steps-off-owner");
      now(x);
      q("update private.posting_route_settings set mode='existing_only' where route='shop_visit';");
      no(
        x.o,
        `show_posting_route_code('${x.id}',${ver(x)},'${visitor.id}','${hex()}')`,
        /posting_route_not_ready/
      );
      q("update private.posting_route_settings set mode='off' where route='shop_visit';");
      assert.equal(call(admin2, `end_posting_route_visit('${w.id}','risk')`).state, "refused");
      assert.equal(call(x.o, `cancel_posting_route_visit('${x.id}')`).state, "cancelled");
      no(x.o, `cancel_posting_route_visit('${x.id}')`, CHANGED);
    });
    q("update private.posting_route_settings set mode='on' where route='shop_visit';");
    await check("the limits of one visit", () => {
      // Also tested above: LIM-F-book_posting_route_visit (4 bookings),
      // LIM-F-use_posting_route_code (5 wrong codes),
      // LIM-F-record_posting_route_id_entry_visit (3), LIM-F-record_posting_route_id_entry_day (5),
      // LIM-F-report_posting_route_visit_photos (3 photos).
      const fill = (v, event, count) =>
        q(
          `insert into private.posting_route_case_events(case_id,event,actor_id) select '${v.id}','${event}','${v.o.id}' from generate_series(1,${count});`
        );
      // LIM-F-show_posting_route_code: 10 codes.
      const v = booked("steps-limit-code");
      now(v);
      fill(v, "code_shown", 9);
      show(v);
      no(v.o, `show_posting_route_code('${v.id}',${ver(v)},'${visitor.id}','${hex()}')`, /PT429/);
      // LIM-F-reserve_posting_route_photo: 12 photos; LIM-F-reserve_posting_route_photo_uploads: 20 uploads.
      const w = matched("steps-limit-photo");
      const photos = [];
      for (let i = 0; i < 12; i++) photos.push(call(visitor, photoSql(w, false)).artifact_id);
      no(visitor, photoSql(w, false), /PT429/);
      for (let i = 0; i < 8; i++) {
        call(visitor, `remove_posting_route_photo('${w.id}','${photos[i]}')`);
        call(visitor, photoSql(w, false));
      }
      call(visitor, `remove_posting_route_photo('${w.id}','${photos[8]}')`);
      no(visitor, photoSql(w, false), /PT429/);
      // LIM-F-report_posting_route_visit_size: 8000 bytes.
      no(visitor, reportSql(w, { notes: "a".repeat(8000) }), /a complete visit report is required/);
    });
    q(`update private.posting_route_settings set mode='off';
      alter table private.posting_route_settings drop constraint posting_route_settings_mode_check;
      alter table private.posting_route_settings add constraint posting_route_settings_mode_check check (mode = 'off');`);
    await check("the rollback refuses once a visit is recorded", () => {
      fails(kit.rollbackSql, "55000", /records exist/);
    });
  }
);
