#!/usr/bin/env node
// Behaviour checks for 20270102180000_shop_visit_approval.sql, after the first
// approval of a shop: its renewal, a change of phone number, the second look,
// the end of an approval and the slot reminder. (The calls and the approval:
// test-foundation-shop-visit-approval.mjs.) The commands have no grant; the
// route is open only in this throwaway database.
//
//   node --import tsx scripts/test-foundation-shop-visit-renewal.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  OPEN_SHOP_VISITS,
  createLivePosts,
  shopApprovalWorld,
  shopVisitWorld,
  useReviewedIdentity,
} from "./lib/foundation-shop-visit-world.mjs";
import { fingerprintOf, runTwoAdminUpdateCheck } from "./lib/foundation-staff-payment-world.mjs";

await runTwoAdminUpdateCheck(
  {
    update: "20270102180000_shop_visit_approval.sql",
    label: "shop-visit-renewal",
    title: "Shop visit renewal",
  },
  async ({ database, check, kit, world, admin, admin2 }) => {
    const { q, json, service, fails } = kit;
    useReviewedIdentity(kit, admin, admin2);
    applySteps(database, [kit.step]);
    createLivePosts(kit);
    const livePost = (p) => q(`select vmtest.live_post('${p.id}','${admin.id}');`);
    q(OPEN_SHOP_VISITS);
    const w = shopVisitWorld(kit, world, admin, admin2);
    const { visitor, visitor2, call, no, row, ver, reportSql, STAFF } = w;
    const { view, callSql, called, approveSql, approve, permission, shown } = shopApprovalWorld(
      kit,
      w,
      admin
    );
    const old = (v) =>
      json(
        `select to_jsonb(r) from private.posting_route_permissions r where r.owner_id='${v.o.id}' order by (ended_at is null) desc,granted_at,id limit 1;`
      );
    const history = (id) =>
      q(
        `select string_agg(event,',' order by created_at,id) from private.posting_route_permission_events where permission_id='${id}';`
      );
    const renewSql = (id) => `invite_posting_route_renewal('${id}')`;
    const lookSql = (id, ok = true) =>
      `record_posting_route_spot_check('${id}',${ok},'Looked at the shop again')`;
    /** A post that a moderator approved, through the real trigger. */
    const moderated = (v) => {
      const id = livePost(v.o);
      q(
        `insert into private.moderation_log(post_id,staff_id,decision,post_revision) select id,'${admin.id}','approve',revision from private.posts where id='${id}';`
      );
      return id;
    };
    const basisOf = (id) =>
      q(`select basis from private.frontend_post_approval_snapshots where post_id='${id}';`);
    const status = (id) =>
      q(`select status||' '||coalesce(status_reason,'-') from private.posts where id='${id}';`);
    const putBack = (v, id) =>
      json(
        kit.staff(
          v.o,
          `select api.execute_my_frontend_post_action('${randomUUID()}','${id}',${q(`select revision from private.posts where id='${id}';`)},'reactivate','business','business');`
        )
      ).status;
    /** One slot the shop bought, as the only thing that runs. */
    const bought = (v) => {
      const grant = randomUUID();
      q(`set session_replication_role=replica;
        insert into private.payments(id,owner_id,product_kind,plan_version_id,amount_cents,currency,snapshot,status,fulfillment_status,completed_at,provider_transaction_id)
          select '${grant}','${v.o.id}','plan',id,5000,'ZAR','{}','complete','fulfilled',now(),'synthetic-${grant.slice(0, 8)}' from private.plan_versions where plan_code='individual_30d' limit 1;
        insert into private.payment_lines(id,payment_id,line_number,plan_version_id,amount_cents) select '${grant}','${grant}',1,id,5000 from private.plan_versions where plan_code='individual_30d' limit 1;
        insert into private.entitlements(id,owner_id,source,payment_id,payment_line_id,slot_capacity,max_photos,max_videos,starts_at,ends_at)
          values('${grant}','${v.o.id}','retail_paid','${grant}','${grant}',1,10,1,now()-interval '1 day',now()+interval '20 days');
        update private.post_activations set entitlement_id='${grant}' where owner_id='${v.o.id}';
        delete from private.entitlements where owner_id='${v.o.id}' and source='staff_grant';`);
    };
    /** Somebody who never took part in anything. */
    let looks = 0;
    const third = (v) => {
      const p = w.reviewer(`approval-looker-${++looks}`, "moderator");
      call(p, `record_posting_route_staff_answer('${v.o.id}',true)`);
      return p;
    };
    /** A renewal by another visitor, up to both calls. */
    const renewed = (
      v,
      { print = fingerprintOf(v.id), who = visitor2, details = {}, look = true, fresh = false } = {}
    ) => {
      // Only some approvals are chosen for a second look.
      if (look && /spot_chosen/.test(history(old(v).id)))
        call(who === visitor ? third(v) : visitor2, lookSql(old(v).id));
      const again = fresh ? `invite_posting_route_visit('${v.o.id}')` : renewSql(old(v).id);
      const r = { o: v.o, id: call(admin, again).case_id };
      w.save(r);
      q(
        `update private.posting_route_cases set details=details||jsonb_build_object('address','${old(v).address_text}')||'${JSON.stringify(details)}' where id='${r.id}';`
      );
      w.book(r);
      w.choose(r, who);
      w.now(r);
      w.show(r);
      assert.equal(w.scan(r, r.digest, who).status, "used");
      w.type(r, r.o, print);
      assert.equal(w.type(r, who, print), "same");
      r.photos = [true, false, false].map((shown) => w.photo(r, shown, who));
      call(who, reportSql(r));
      q(
        `set session_replication_role=replica;update private.posting_route_cases set visit_at=visit_at-interval '1 day' where id='${r.id}';`
      );
      call(admin, callSql(r, "number"));
      view(r);
      call(admin, callSql(r, "video"));
      return r;
    };
    await check("a renewal: another visitor, the same person, and the posts stay approved", () => {
      const v = called("approval-renew");
      const first = approve(v);
      const live = moderated(v);
      assert.equal(basisOf(live), first);
      bought(v);
      assert.equal(shown(live), "t");
      no(admin, `invite_posting_route_visit('${v.o.id}')`, /posting_route_not_ready/);
      no(visitor, renewSql(first), /42501/);
      const r = renewed(v, { look: false });
      assert.equal(row(r).renewal_of, v.id);
      // The second look at the first approval is not skipped by a renewal.
      no(admin, approveSql(r), /posting_route_second_look/);
      call(visitor2, lookSql(first));
      const second = approve(r);
      assert.notEqual(second, first);
      assert.match(history(first), /ended$/);
      assert.match(history(second), /renewed/);
      assert.equal(
        q(`select basis from private.frontend_post_approval_snapshots where post_id='${live}';`),
        second
      );
      // Paused by the owner, it returns at once: it is the same shop.
      q(`update private.posts set status='paused',revision=revision+1 where id='${live}';`);
      assert.equal(putBack(v, live), "live");
      // The next year the first visitor may come again, never the last one.
      const soon = { o: v.o, id: call(admin, renewSql(second)).case_id };
      w.save(soon);
      w.book(soon);
      no(admin, `choose_posting_route_visitor('${soon.id}',${ver(soon)},'${visitor2.id}')`, STAFF);
      call(admin, `end_posting_route_visit('${soon.id}','no_visitor')`);
      const third = approve(renewed(v, { who: visitor }));
      assert.match(history(third), /renewed/);
      assert.equal(shown(live), "t");
      assert.equal(basisOf(live), third);
      assert.equal(
        q(
          `select count(*) from private.posting_route_permissions where owner_id='${v.o.id}' and ended_at is null;`
        ),
        "1"
      );
    });
    await check(
      "who took part before: never the same visitor, never the visitor as approver",
      () => {
        const v = called("approval-chain");
        const first = approve(v);
        const r = { o: v.o, id: call(admin, renewSql(first)).case_id };
        no(admin, renewSql(first), /posting_route_visit_open/);
        w.save(r);
        w.book(r);
        no(admin, `choose_posting_route_visitor('${r.id}',${ver(r)},'${visitor.id}')`, STAFF);
        no(admin2, `choose_posting_route_visitor('${r.id}',${ver(r)},'${admin.id}')`, STAFF);
        assert.ok(w.choose(r, visitor2));
        // Also after the approval ended: a first visit again is no way around it.
        call(admin, `end_posting_route_approval('${first}','The shop closed its doors')`);
        assert.equal(row(r).state, "refused");
        assert.equal(permission(v).end_reason, "The shop closed its doors");
        const again = {
          o: v.o,
          id: call(admin, `invite_posting_route_visit('${v.o.id}')`).case_id,
        };
        w.save(again);
        w.book(again);
        no(
          admin,
          `choose_posting_route_visitor('${again.id}',${ver(again)},'${visitor.id}')`,
          STAFF
        );
      }
    );
    await check("a renewal for another shop: its posts wait for a new review", () => {
      const v = called("approval-moved");
      const first = approve(v);
      const live = moderated(v);
      bought(v);
      const r = renewed(v, { details: { address: "99 Another Road", name: "Another Shop" } });
      const second = approve(r);
      assert.equal(basisOf(live), first);
      assert.equal(status(live), "paused approval_changed");
      assert.equal(shown(live), "f");
      assert.notEqual(putBack(v, live), "live");
      assert.equal(shown(live), "f");
      assert.notEqual(second, first);
    });
    await check("a renewal needs a week, and ends with the approval", () => {
      const v = called("approval-week");
      const first = approve(v);
      const ends = (days) =>
        q(
          `set session_replication_role=replica;update private.posting_route_permissions set expires_at=now()+interval '${days} days' where id='${first}';`
        );
      ends(6);
      no(admin, renewSql(first), /posting_route_stop_changed/);
      ends(8);
      const id = call(admin, renewSql(first)).case_id;
      assert.equal(
        q(
          `select c.expires_at=r.expires_at from private.posting_route_cases c,private.posting_route_permissions r where c.id='${id}' and r.id='${first}';`
        ),
        "t"
      );
    });
    await check("an approval that runs out takes its posts down", () => {
      const v = called("approval-ran-out");
      const first = approve(v);
      const live = moderated(v);
      q(
        `set session_replication_role=replica;update private.posting_route_permissions set granted_at=granted_at-interval '2 days',expires_at=now()-interval '1 minute' where id='${first}';`
      );
      assert.equal(json("select internal.run_retention(1000)").posting_routes.failed, 0);
      assert.ok(permission(v).ended_at);
      assert.equal(status(live), "paused approval_changed");
      assert.equal(shown(live), "f");
    });
    await check("the number and the town of a booked visit stay until it ended", () => {
      const v = called("approval-held");
      const first = approve(v);
      const r = { o: v.o, id: call(admin, renewSql(first)).case_id };
      w.save(r);
      const open = `open_posting_route_phone_change('${first}','The old number was lost')`;
      const move = (city) =>
        kit.staff(v.o, `select api.confirm_verification_locality('gp','${city}');`);
      call(admin, open);
      assert.equal(q(`select internal.posting_route_phone_change_open('${v.o.id}');`), first);
      w.book(r);
      assert.equal(q(`select internal.posting_route_phone_change_open('${v.o.id}') is null;`), "t");
      no(admin, open, /posting_route_visit_open/);
      fails(move("gp_pretoria"), "PT409", /posting_route_visit_open/);
      assert.equal(json(move("gp_johannesburg")).reused, true);
      call(admin, `end_posting_route_visit('${r.id}','no_visitor')`);
      assert.equal(json(move("gp_pretoria")).reused, false);
    });
    await check("a second look that is still open waits for no new approval", () => {
      const v = called("approval-look-open");
      const first = approve(v);
      q(
        `insert into private.posting_route_permission_events(permission_id,event) select '${first}','spot_chosen' where not exists(select 1 from private.posting_route_permission_events where permission_id='${first}' and event='spot_chosen');`
      );
      call(admin, `end_posting_route_approval('${first}','The shop moved away')`);
      const r = renewed(v, { fresh: true, look: false });
      no(admin, approveSql(r), /posting_route_second_look/);
      // Recorded after the end too, or the shop could never be approved again.
      assert.equal(call(third(v), lookSql(first, false)).as_reported, false);
      assert.match(history(first), /ended,spot_failed$/);
      // It went wrong: not by the administrator who gave that approval.
      no(admin, approveSql(r), STAFF);
      const other = w.reviewer("approval-other-admin", "admin");
      call(other, `record_posting_route_staff_answer('${v.o.id}',true)`);
      assert.ok(approve(r, other));
    });
    await check("who was chosen and replaced before the visit took no part in it", () => {
      const v = called("approval-replaced");
      q(
        `insert into private.posting_route_case_people(case_id,staff_id,side) values('${v.id}','${visitor2.id}','gathering');`
      );
      const first = approve(v);
      q(
        `insert into private.posting_route_permission_events(permission_id,event) select '${first}','spot_chosen' where not exists(select 1 from private.posting_route_permission_events where permission_id='${first}' and event='spot_chosen');`
      );
      no(visitor, lookSql(first), STAFF);
      // The look and the next visit, by the same third person.
      assert.ok(approve(renewed(v)));
    });
    await check("an approval that ends, and a renewal that came too late", () => {
      const v = called("approval-ends");
      const id = approve(v);
      const live = moderated(v);
      assert.equal(shown(live), "t");
      call(admin, `end_posting_route_approval('${id}','The shop was sold')`);
      assert.equal(status(live), "paused approval_changed");
      assert.equal(shown(live), "f");
      const late = called("approval-too-late");
      const before = approve(late);
      const r = renewed(late);
      const expires = (when) =>
        q(
          `set session_replication_role=replica;update private.posting_route_permissions set granted_at=granted_at-interval '2 days',expires_at=${when} where id='${before}';`
        );
      expires("now()-interval '1 hour'");
      no(admin, approveSql(r), /posting_route_stop_changed/);
      q(
        `set session_replication_role=replica;update private.posting_route_permissions set ended_at=now(),end_reason='Synthetic end' where id='${before}';`
      );
      no(admin, approveSql(r), /posting_route_stop_changed/);
    });
    await check("who visits for a renewal neither ends the approval nor is close to before", () => {
      const v = called("approval-sides");
      const first = approve(v);
      const r = { o: v.o, id: call(admin, renewSql(first)).case_id };
      w.save(r);
      w.book(r);
      const goes = w.reviewer("approval-sides-admin", "admin");
      call(goes, `record_posting_route_staff_answer('${v.o.id}',true)`);
      w.choose(r, goes);
      no(goes, `end_posting_route_approval('${first}','The shop closed its doors')`, STAFF);
      call(admin, `end_posting_route_visit('${r.id}','no_visitor')`);
      const again = renewed(v);
      const shared = "+27830008899";
      q(`set session_replication_role=replica;insert into private.verification_phone_proofs(owner_id,challenge_id,phone,verified_at,revoked_at)
        select x,gen_random_uuid(),'${shared}',now()-interval '2 days',now()-interval '1 day' from unnest(array['${visitor.id}','${visitor2.id}']::uuid[]) x;`);
      no(admin, approveSql(again), STAFF);
      q(
        `set session_replication_role=replica;delete from private.verification_phone_proofs where phone='${shared}';`
      );
      assert.ok(approve(again));
    });
    await check("a renewal of another person, or of a stopped approval, is refused", () => {
      const v = called("approval-other");
      const first = approve(v);
      const r = renewed(v, { print: fingerprintOf("approval-somebody-else") });
      no(admin, approveSql(r), /posting_route_other_person/);
      assert.equal(permission(v).id, first);
      call(admin, `end_posting_route_visit('${r.id}','not_confirmed')`);
      call(visitor2, `stop_posting_route('${first}','Synthetic risk reason')`);
      no(admin, renewSql(first), /posting_route_stop_changed/);
      call(admin, `end_posting_route_approval('${first}','Ended after the stop')`);
      no(
        admin,
        `end_posting_route_approval('${first}','Ended after the stop')`,
        /posting_route_stop_changed/
      );
    });
    await check("an address in use is known before anybody travels", () => {
      const a = called("approval-before-travel");
      approve(a);
      const b = w.invited("approval-before-travel2");
      w.save(b, "Synthetic Corner Store", old(a).address_text.toUpperCase());
      w.book(b);
      no(
        admin,
        `choose_posting_route_visitor('${b.id}',${ver(b)},'${visitor.id}')`,
        /posting_route_same_address/
      );
      // The rule of the table and the one of the command are one rule.
      for (const text of ["Shop 2, 12 Main St.", "12  Émile Street", "Unit 7B / 3rd Floor"])
        q(
          `do $$begin if internal.posting_route_address_key('${text}') is distinct from btrim(regexp_replace(lower(regexp_replace(normalize('${text}',NFKD),'[\\u0300-\\u036F]','','g')),'[^a-z0-9]+',' ','g')) then raise exception 'differs'; end if; end$$;`
        );
      assert.equal(
        q(
          "select count(*) from private.posting_route_permissions where address_key is distinct from internal.posting_route_address_key(address_text);"
        ),
        "0"
      );
    });
    await check("one change of phone number, opened by an administrator, then a visit", () => {
      const v = called("approval-phone");
      const first = approve(v);
      q(
        `set session_replication_role=replica;update private.verification_phone_proofs set contact_changed_at=now()-interval '20 days' where owner_id='${v.o.id}';`
      );
      let n = 0;
      const ask = (phone) =>
        service(
          `select api.create_verification_phone_challenge('${v.o.id}','${phone}','${"h".repeat(40)}${++n}');`
        );
      const fresh = "+27830007001";
      fails(ask(fresh), "PT409", /phone_change_identity_required/);
      no(
        visitor2,
        `open_posting_route_phone_change('${first}','The old number was lost')`,
        /42501/
      );
      const live = moderated(v);
      bought(v);
      const open = `open_posting_route_phone_change('${first}','The old number was lost')`;
      call(admin, open);
      no(admin, open, /posting_route_phone_opened/);
      assert.equal(shown(live), "t");
      const done = (c, hash) =>
        json(service(`select api.finalize_verification_phone('${v.o.id}','${c}','${hash}');`));
      const c = json(ask(fresh)).challenge_id;
      q(`update private.verification_phone_challenges set attempts=1 where id='${c}';`);
      assert.equal(done(c, `${"h".repeat(40)}${n}`).verified, true);
      assert.match(history(first), /phone_opened,phone_changed$/);
      // Nothing may be posted until the visit, and no second change.
      assert.equal(status(live), "paused approval_changed");
      assert.equal(shown(live), "f");
      no(admin, open, /posting_route_phone_opened/);
      assert.equal(q(`select internal.posting_permission_key('${v.o.id}',null) is null;`), "t");
      q(
        `set session_replication_role=replica;update private.verification_phone_proofs set contact_changed_at=now()-interval '20 days' where owner_id='${v.o.id}';`
      );
      fails(ask("+27830007002"), "PT409", /phone_change_identity_required/);
      const r = renewed(v);
      const second = approve(r);
      assert.equal(
        q(`select phone from private.posting_route_permissions where id='${second}';`),
        fresh
      );
      assert.equal(q(`select internal.posting_basis('${v.o.id}');`), second);
      assert.equal(basisOf(live), first);
      assert.notEqual(putBack(v, live), "live");
      const late = called("approval-phone-late");
      const id = approve(late);
      call(admin, `open_posting_route_phone_change('${id}','The old number was lost')`);
      q(
        `set session_replication_role=replica;update private.posting_route_permission_events set created_at=now()-interval '25 hours' where permission_id='${id}' and event='phone_opened';`
      );
      assert.equal(
        q(`select internal.posting_route_phone_change_open('${late.o.id}') is null;`),
        "t"
      );
    });
    await check("the second look: chosen by the server, never by who took part", () => {
      const v = called("approval-spot");
      const id = approve(v);
      const look = (ok) => lookSql(id, ok);
      q(
        `insert into private.posting_route_permission_events(permission_id,event) select '${id}','spot_chosen' where not exists(select 1 from private.posting_route_permission_events where permission_id='${id}' and event='spot_chosen');`
      );
      no(admin, look(true), STAFF);
      no(visitor, look(true), STAFF);
      assert.equal(call(visitor2, look(false)).as_reported, false);
      assert.ok(permission(v).stopped_at);
      assert.match(history(id), /spot_failed/);
      no(visitor2, look(true), /posting_route_stop_changed/);
      // The last three were not chosen, the one before them was: this one is.
      q(`set session_replication_role=replica;
        do $$declare cols text; begin
          select string_agg(quote_ident(attname),',') into cols from pg_attribute where attrelid='private.posting_route_permissions'::regclass
            and attnum>0 and not attisdropped and attgenerated='';
          execute format('insert into private.posting_route_permissions(%1$s) select %1$s from (select (jsonb_populate_record(r,jsonb_build_object(
            ''id'',gen_random_uuid(),''owner_id'',gen_random_uuid(),''route_key'',translate(encode(sha256(convert_to(gen_random_uuid()::text,''UTF8'')),''base64''),''+/='',''-_''),
            ''granted_at'',now()+n*interval ''1 millisecond'',''ended_at'',now()+interval ''1 second'',
            ''end_reason'',''Synthetic end ''||n,''stopped_at'',null,''stop_reason'',null))).* from private.posting_route_permissions r
            cross join generate_series(1,12) n where r.id=%2$L) x',cols,'${id}');
          insert into private.posting_route_permission_events(permission_id,event) select x.id,'spot_chosen' from private.posting_route_permissions x where x.end_reason='Synthetic end 9';
        end$$;`);
      const next = approve(called("approval-spot-next"));
      assert.match(history(next), /spot_chosen/);
      q(
        "set session_replication_role=replica;delete from private.posting_route_permission_events e using private.posting_route_permissions x where x.id=e.permission_id and x.end_reason like 'Synthetic end %';delete from private.posting_route_permissions where end_reason like 'Synthetic end %';"
      );
    });
    await check("no renewal reminder when the approval ends first", () => {
      const ends = (p, days) =>
        q(
          `set session_replication_role=replica;update private.posting_route_permissions set expires_at=now()+interval '${days} days' where owner_id='${p.id}';`
        );
      const v = called("approval-remind");
      approve(v);
      const grant = randomUUID();
      q(`set session_replication_role=replica;
        insert into private.payments(id,owner_id,product_kind,plan_version_id,amount_cents,currency,snapshot,status,fulfillment_status,completed_at,provider_transaction_id)
          select '${grant}','${v.o.id}','plan',id,5000,'ZAR','{}','complete','fulfilled',now(),'synthetic-${grant.slice(0, 8)}' from private.plan_versions where plan_code='individual_30d' limit 1;
        insert into private.payment_lines(id,payment_id,line_number,plan_version_id,amount_cents) select '${grant}','${grant}',1,id,5000 from private.plan_versions where plan_code='individual_30d' limit 1;
        insert into private.entitlements(id,owner_id,source,payment_id,payment_line_id,slot_capacity,max_photos,max_videos,starts_at,ends_at)
          values('${grant}','${v.o.id}','retail_paid','${grant}','${grant}',1,10,1,now()-interval '29 days',now()+interval '1 day');`);
      const reminded = () => {
        q(service("select api.run_slot_renewals(100);"));
        return q(
          `select count(*) from private.outbox_events where dedupe_key='slot_renewal_reminder:${grant}';`
        );
      };
      ends(v.o, 20);
      assert.equal(reminded(), "0");
      ends(v.o, 60);
      assert.equal(reminded(), "1");
    });
    await check("five years after closing: a report or a stop keeps every visit", () => {
      for (const why of ["report", "stop"]) {
        const v = called(`approval-five-${why}`);
        const id = approve(v);
        // A second visit that never finished.
        const open = call(admin, renewSql(id)).case_id;
        if (why === "stop") {
          moderated(v);
          call(visitor2, `stop_posting_route('${id}','Synthetic risk reason')`);
        }
        q(`select internal.close_account_now('${v.o.id}','member','${v.o.id}')`);
        q(`set session_replication_role=replica;
          update private.account_closures set closed_at=closed_at-interval '6 years',evidence_delete_after=evidence_delete_after-interval '6 years' where user_id='${v.o.id}';
          update private.posting_route_permissions set granted_at=granted_at-interval '6 years',expires_at=expires_at-interval '6 years',stopped_at=stopped_at-interval '6 years',
            ended_at=coalesce(ended_at,now())-interval '6 years',end_reason=coalesce(end_reason,'Synthetic end') where id='${id}';
          update private.posting_route_stops set stopped_at=stopped_at-interval '6 years' where permission_id='${id}';
          update private.posting_route_cases set invited_at=invited_at-interval '6 years',expires_at=expires_at-interval '6 years',ended_at=ended_at-interval '6 years' where owner_id='${v.o.id}';
          update private.evidence_artifacts set state='deleted',deleted_at=now() where owner_id='${v.o.id}';`);
        if (why === "report")
          q(
            `insert into private.reports(subject_account_id,category,description,reporter_ip_hmac) values('${v.o.id}','scam','Synthetic open report','${fingerprintOf("five")}');`
          );
        const left = () =>
          q(`select concat_ws(' ',(select count(*) from private.evidence_cases where id in('${v.id}','${open}')),(select count(*) from private.posting_route_cases where id='${v.id}'),
            (select count(*) from private.posting_route_case_events where case_id='${v.id}')>0,(select count(*) from private.posting_route_permissions where id='${id}'));`);
        const clean = () => {
          for (let i = 0; i < 4; i++)
            assert.equal(json("select internal.run_retention(1000)").posting_routes.failed, 0);
        };
        clean();
        assert.equal(left(), "2 1 t 1", why);
        q(
          why === "report"
            ? `set session_replication_role=replica;update private.reports set status='resolved',resolved_at=now(),resolved_by='${admin.id}',resolution_note='Synthetic note' where subject_account_id='${v.o.id}';`
            : `set session_replication_role=replica;update private.posting_route_stops set restore_proposed_by='${admin.id}',restore_proposed_at=now()-interval '6 years',restore_reason='Synthetic restore',restored_by='${admin2.id}',restored_at=now()-interval '6 years' where permission_id='${id}';
                update private.frontend_content_holds set released_at=now(),release_reason='Synthetic release',released_by='${admin2.id}' where account_id='${v.o.id}';`
        );
        clean();
        assert.equal(left(), "0 0 f 0", why);
      }
    });
  }
);
