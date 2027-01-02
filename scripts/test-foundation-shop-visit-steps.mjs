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
import {
  CLOSE_SHOP_VISITS,
  OPEN_SHOP_VISITS,
  shopVisitWorld,
  useReviewedIdentity,
} from "./lib/foundation-shop-visit-world.mjs";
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
  "internal.posting_route_took_part(uuid,uuid,text)",
  "internal.posting_route_address_key(text)",
  "internal.posting_route_own_identity(uuid,text)",
  "internal.posting_route_hour_fits(uuid[],uuid[],timestamptz)",
  "internal.join_posting_route_case(uuid,uuid,uuid,text)",
  "internal.posting_route_visitors(uuid,uuid,timestamp with time zone)",
  "internal.void_posting_route_visit(uuid)",
  "internal.invite_posting_route_visit(uuid)",
  "internal.save_posting_route_visit_details(uuid,integer,text,text,text)",
  "internal.book_posting_route_visit(uuid,integer,timestamp with time zone,text)",
  "internal.choose_posting_route_visitor(uuid,integer,uuid)",
  "internal.show_posting_route_code(uuid,integer,uuid,text)",
  "internal.use_posting_route_code(uuid,integer,text)",
  "internal.record_posting_route_id_entry(uuid,integer,uuid,uuid,uuid,text)",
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
    const { q, fails } = kit;
    useReviewedIdentity(kit, admin, admin2);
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
    const {
      visitor,
      visitor2,
      refuses,
      call,
      no,
      CHANGED,
      NOT_FOUND,
      STAFF,
      hex,
      owner,
      row,
      ver,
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
    } = shopVisitWorld(kit, world, admin, admin2);
    await check("with the route off nothing starts; ending works", () => {
      const o = owner("steps-off");
      no(admin, `invite_posting_route_visit('${o.id}')`, /posting_route_not_ready/);
    });
    q(OPEN_SHOP_VISITS);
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
        "'Shop','7 . . . . . . .','mall_store'",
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
      // An administrator who visits cannot end the visit as an administrator.
      no(admin2, `end_posting_route_visit('${v.id}','risk')`, STAFF);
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
    await check("an entry that arrives late counts for nothing", () => {
      const v = booked("steps-late");
      now(v);
      show(v);
      scan(v);
      const a = fingerprintOf("late"),
        first = [entry(v, v.o, a), entry(v, visitor, a)];
      show(v);
      scan(v);
      for (const sql of first) refuses(`select internal.${sql};`, CHANGED);
      assert.equal(type(v, v.o, a), "waiting");
      const second = [entry(v, v.o, a), entry(v, visitor, a)];
      // The same people and sessions, booked again.
      book(v);
      choose(v);
      now(v);
      show(v);
      scan(v);
      for (const sql of [...first, ...second]) refuses(`select internal.${sql};`, CHANGED);
      refuses(`select internal.${entry(v, v.o, a, ver(v) - 1)};`, CHANGED);
      refuses(`select internal.${entry(v, v.o, a, "null")};`, /22023/);
      // The other person signed out after typing.
      assert.equal(type(v, v.o, a), "waiting");
      const aal = (level) =>
        q(`update auth.sessions set aal='${level}' where id='${v.o.session}';`);
      aal("aal1");
      refuses(`select internal.${entry(v, visitor, a)};`, CHANGED);
      aal("aal2");
      // The code never outlives the hour, and the hour is checked as well.
      assert.equal(
        q(
          `select bool_and(c.expires_at<=x.visit_at+interval '1 hour') from private.posting_route_case_codes c join private.posting_route_cases x on x.id=c.case_id where x.id='${v.id}';`
        ),
        "t"
      );
      const shift = (by) =>
        q(
          `set session_replication_role=replica;update private.posting_route_cases set visit_at=visit_at+interval '${by}' where id='${v.id}';`
        );
      shift("-1 hour");
      refuses(`select internal.${entry(v, visitor, a)};`, CHANGED);
      shift("1 hour");
      assert.equal(type(v, visitor, a), "same");
    });
    await check("the number of somebody who works on the visit confirms nobody", () => {
      const v = booked("steps-own");
      now(v);
      for (const who of [visitor, admin]) {
        show(v);
        scan(v);
        const own = q(
          `select identity_hmac from private.accepted_identity_facts where owner_id='${who.id}' limit 1;`
        );
        assert.match(own, /^[\w-]{43}$/);
        assert.equal(type(v, v.o, own), "waiting");
        assert.equal(type(v, visitor, own), "different");
        assert.equal(row(v).identity_hmac, null);
      }
      assert.match(events(v), /id_conflict,.*id_conflict$/);
    });
    await check("every command needs the version the person saw", () => {
      const v = invited("steps-version");
      for (const [who, sql] of [
        [
          v.o,
          `save_posting_route_visit_details('${v.id}',null,'Shop','12 Road Street','mall_store')`,
        ],
        [v.o, `book_posting_route_visit('${v.id}',null,'${hours[30]}','visit-v1')`],
        [admin, `choose_posting_route_visitor('${v.id}',null,'${visitor.id}')`],
        [v.o, `show_posting_route_code('${v.id}',null,'${visitor.id}','${hex()}')`],
        [visitor, `use_posting_route_code('${v.id}',null,'${hex()}')`],
      ])
        no(who, sql, /the version is required/);
    });
    await check("an hour holds no more visits than there are visitors for them", () => {
      const a = invited("steps-full"),
        b = invited("steps-full2");
      for (const who of [visitor2, admin2])
        call(who, `record_posting_route_staff_answer('${b.o.id}',false)`);
      save(a);
      save(b);
      book(a);
      // One person can visit the second shop, and others the first: both fit.
      book(b, a.at);
      no(
        admin,
        `choose_posting_route_visitor('${a.id}',${ver(a)},'${visitor.id}')`,
        /posting_route_visitor_needed/
      );
      choose(a, visitor2);
      assert.ok(choose(b, visitor));
    });
    await check("an hour is full only when the visitors really do not fit", () => {
      const only = (label, ...who) => {
        const v = invited(label);
        for (const p of [admin2, visitor, visitor2])
          if (!who.includes(p)) call(p, `record_posting_route_staff_answer('${v.o.id}',false)`);
        save(v);
        return v;
      };
      const a = only("steps-fit", visitor),
        b = only("steps-fit2", visitor, visitor2),
        c = only("steps-fit3", visitor2);
      book(a);
      book(b, a.at);
      no(
        c.o,
        `book_posting_route_visit('${c.id}',${ver(c)},'${a.at}','visit-v1')`,
        /posting_route_hour_taken/
      );
      no(
        admin,
        `choose_posting_route_visitor('${b.id}',${ver(b)},'${visitor.id}')`,
        /posting_route_visitor_needed/
      );
      choose(b, visitor2);
      choose(a, visitor);
      // A replaced visitor is free for the other visit of that hour.
      const f = only("steps-fit6", visitor, visitor2),
        g = only("steps-fit7", visitor, visitor2);
      book(f);
      choose(f, visitor);
      book(g, f.at);
      assert.ok(choose(f, visitor2));
      assert.ok(choose(g, visitor));
      // A visit that nobody can do any more does not fill the hour for others.
      const dead = only("steps-fit8", visitor),
        alive = only("steps-fit9", visitor, visitor2);
      book(dead);
      call(visitor, `record_posting_route_staff_answer('${dead.o.id}',false)`);
      assert.ok(book(alive, dead.at));
      // Two shops that one person each can visit fit one hour.
      const d = only("steps-fit4", visitor),
        e = only("steps-fit5", visitor2);
      book(d);
      book(e, d.at);
    });
    await check("a visit that failed is never repeated by the same visitor", () => {
      const v = matched("steps-failed");
      call(visitor, `refuse_posting_route_visit('${v.id}','not_the_person')`);
      const again = { o: v.o, id: call(admin, `invite_posting_route_visit('${v.o.id}')`).case_id };
      save(again);
      book(again);
      no(admin, `choose_posting_route_visitor('${again.id}',${ver(again)},'${visitor.id}')`, STAFF);
      assert.ok(choose(again, visitor2));
    });
    await check("five different numbers a day stop the account, also in a new visit", () => {
      const o = owner("steps-day");
      const again = () => {
        const v = { o, id: call(admin, `invite_posting_route_visit('${o.id}')`).case_id };
        save(v);
        book(v);
        choose(v);
        now(v);
        show(v);
        scan(v);
        return v;
      };
      for (const count of [3, 2]) {
        const v = again();
        for (let i = 0; i < count; i++) {
          if (i) {
            show(v);
            scan(v);
          }
          assert.equal(type(v, o, fingerprintOf("a")), "waiting");
          assert.equal(type(v, visitor, fingerprintOf("b")), "different");
        }
        call(o, `cancel_posting_route_visit('${v.id}')`);
      }
      assert.equal(type(again(), o), "stopped");
      const other = booked("steps-day2");
      now(other);
      show(other);
      scan(other);
      assert.equal(type(other, other.o), "waiting");
    });
    await check("another visitor starts the visit again; who was chosen stays recorded", () => {
      const v = booked("steps-other-visitor");
      const at = row(v).visit_at;
      now(v);
      show(v);
      scan(v);
      const digest = v.digest,
        before = ver(v);
      type(v, v.o);
      q(
        `set session_replication_role=replica;update private.posting_route_cases set visit_at='${at}' where id='${v.id}';`
      );
      choose(v, visitor2);
      const r = row(v);
      assert.deepEqual([r.version, r.visitor_id, r.visit_word], [before + 1, visitor2.id, null]);
      assert.equal(
        q(
          `select (select count(*) from private.posting_route_case_codes where case_id='${v.id}')+(select count(*) from private.posting_route_case_entries where case_id='${v.id}')`
        ),
        "0"
      );
      assert.equal(
        q(
          `select count(*) from private.posting_route_case_people where case_id='${v.id}' and side='gathering';`
        ),
        "2"
      );
      now(v);
      no(visitor, `use_posting_route_code('${v.id}',${ver(v)},'${digest}')`, NOT_FOUND);
      assert.equal(scan(v, digest, visitor2).status, "refused");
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
      const second = photo(v);
      const extra = photo(v);
      no(visitor, reportSql(v), /posting_route_photos/);
      // Two photos, one with the owner: still one short, also while it uploads.
      call(visitor, `remove_posting_route_photo('${v.id}','${extra}')`);
      call(visitor, `remove_posting_route_photo('${v.id}','${second}')`);
      photo(v, true);
      no(visitor, reportSql(v), /posting_route_photos/);
      const uploading = call(visitor, photoSql(v, false)).artifact_id;
      no(visitor, reportSql(v), /posting_route_photos/);
      call(visitor, `remove_posting_route_photo('${v.id}','${uploading}')`);
      photo(v);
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
      no(visitor, `end_posting_route_visit('${w.id}','risk')`, /42501/);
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
    q(CLOSE_SHOP_VISITS);
    await check("the rollback refuses once a visit is recorded", () => {
      fails(kit.rollbackSql, "55000", /records exist/);
    });
  }
);
