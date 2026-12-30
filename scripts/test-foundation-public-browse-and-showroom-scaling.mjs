#!/usr/bin/env node
// Behaviour checks for 20261228021000_public_browse_and_showroom_scaling.sql:
// payment-owner FK constraints, five narrow indexes,
// private.browse_eligible_posts (the same posts as private.public_eligible_posts),
// GIN-indexed text search & narrow CTEs in internal.search_posts(jsonb), and
// materialized CTEs + top-N queues in internal.showroom_feed(jsonb).
//
//   node --import tsx scripts/test-foundation-public-browse-and-showroom-scaling.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { assertReadOnlyPreflight, executeGrants, sqlJsonb } from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  applyAndProveRollback,
  functionBodyMd5,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";
import { RANDOM_SLOTS_SQL } from "./lib/foundation-random-slots.mjs";

const UPDATE = "20261228021000_public_browse_and_showroom_scaling.sql";
const FNS = {
  "internal.search_posts(jsonb)": [
    "189e27da5609c606b7b6c0eb9d968cbe",
    "8ffc70941dc8b7e074b2fe59cf7e2282",
  ],
  "internal.showroom_feed(jsonb)": [
    "090e1efb3c3551c0e7a3a0552e7dfc0e",
    "9fe522f6b63f4c2b71053b0423649fd9",
  ],
};
// Unchanged by the update: the preflight and the update stop when they drift.
const VIEWS = {
  "private.current_account_access": [
    "9a1f4dc3790898dba79a3074d97e4ee7",
    "9a1f4dc3790898dba79a3074d97e4ee7",
  ],
  "private.public_eligible_posts": [
    "921182c5875ae0f33536c11e2b85c8a2",
    "921182c5875ae0f33536c11e2b85c8a2",
  ],
};
const NEW_VIEW = "private.browse_eligible_posts";
const NEW_VIEW_MD5 = "9fca084596eb68ae34deed1651b38a70";
const NEW_FN = "internal.search_text_candidates(text[],text)";
const NEW_FN_MD5 = "f3f62ee83c56c4ddcb7b68bdb9df80d7";
const INDEXES = [
  "private.payments_not_complete_id_idx",
  "private.entitlements_payment_owner_idx",
  "private.media_objects_ready_video_idx",
  "private.posts_live_non_event_elig_idx",
  "private.post_media_purpose_position_post_idx",
];
const LABEL = "public browse and showroom scaling";
const NOT_APPLIED =
  /^public browse and showroom scaling: update not applied; eligible live posts: \d+$/;
const APPLIED = /^public browse and showroom scaling: already applied; eligible live posts: \d+$/;

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "pbss", title: "Public browse and showroom scaling" },
  async ({ database, check, kit, world, admin, admin2 }) => {
    const { q, json, fails, asRole, fingerprint, preflight, steps, index } = kit;
    const anon = (sql) => asRole("anon", sql);
    const bodyMd5 = (sig) => functionBodyMd5(kit, sig);
    const viewMd5 = (v) =>
      q(
        `select coalesce(md5(replace(pg_get_viewdef(to_regclass('${v}'), true), E'\\r\\n', E'\\n')), 'missing');`
      );

    await check(
      "before the update: reviewed view and function hashes, helper and indexes absent",
      () => {
        assert.equal(bodyMd5(NEW_FN), "missing", NEW_FN);
        assert.equal(viewMd5(NEW_VIEW), "missing", NEW_VIEW);
        for (const [v, [reviewed]] of Object.entries(VIEWS)) assert.equal(viewMd5(v), reviewed, v);
        for (const [fn, [reviewed]] of Object.entries(FNS)) assert.equal(bodyMd5(fn), reviewed, fn);
        for (const idx of INDEXES)
          assert.equal(
            q(`select coalesce(to_regclass('${idx}')::text, 'missing');`),
            "missing",
            idx
          );
      }
    );

    await check(
      "preflight: read-only before update; premature rollback and view/function drift refused",
      () => {
        const [summary, ...problems] = preflight();
        assert.deepEqual(problems, []);
        assert.equal(summary[0], "summary");
        assert.match(summary[1], NOT_APPLIED);
        assertReadOnlyPreflight(database, kit.preflightSql);

        const beforeFp = fingerprint();
        assert.match(fails(kit.rollbackSql, "55000"), /rollback precondition/);
        assert.equal(fingerprint(), beforeFp);

        for (const sig of Object.keys(FNS)) {
          const live = q(`select pg_get_functiondef('${sig}'::regprocedure);`);
          q(
            `do $$begin execute replace(pg_get_functiondef('${sig}'::regprocedure),'AS $function$','AS $function$ '); end$$;`
          );
          const rows = preflight();
          assert.equal(rows.length, 2, JSON.stringify(rows));
          assert.ok(rows[0][1].startsWith(`${LABEL}: unexpected state;`), rows[0][1]);
          assert.ok(rows[1][1].startsWith(`${sig} is neither the reviewed definition`), rows[1][1]);
          assert.match(fails(kit.step.sql, "55000"), /public browse scaling precondition/);
          q(`${live};`);
        }

        for (const v of Object.keys(VIEWS)) {
          const def = q(`select pg_get_viewdef(to_regclass('${v}'), true);`);
          q(
            `create or replace view ${v} with (security_invoker=true) as select null::uuid as id where false;`
          );
          const rows = preflight();
          assert.equal(rows.length, 2, JSON.stringify(rows));
          assert.ok(rows[0][1].startsWith(`${LABEL}: unexpected state;`), rows[0][1]);
          assert.ok(rows[1][1].startsWith(`${v} is neither the reviewed definition`), rows[1][1]);
          assert.match(fails(kit.step.sql, "55000"), /public browse scaling precondition/);
          q(
            `create or replace view ${v} with (security_invoker=true) as ${def}; alter view ${v} owner to postgres; revoke all on ${v} from public;`
          );
        }
        assert.equal(fingerprint(), beforeFp);
      }
    );

    const cleanOwner = world.user("pbss-clean");
    const closedOwner = world.user("pbss-closed");
    const restrictedOwner = world.user("pbss-restricted");
    const liftedOwner = world.user("pbss-lifted");
    const emergencyOwner = world.user("pbss-emergency");
    const teamMember = world.user("pbss-member");
    const staffA = admin;
    const staffB = admin2;

    q(`
      create or replace function vmtest.pay_line(
        p_owner uuid, p_status text default 'complete', p_renews uuid default null, p_slots integer default 1
      ) returns table(payment_id uuid, line_id uuid) language plpgsql as $$
      declare
        pv uuid;
        pid uuid := gen_random_uuid();
        lid uuid := gen_random_uuid();
      begin
        pv := 'd6ca48e5-43be-40df-8d8c-72c98a6fda96'::uuid;
        insert into private.payments(
          id, owner_id, product_kind, plan_version_id, amount_cents, currency, snapshot,
          status, fulfillment_status, provider, provider_transaction_id, completed_at
        ) values (
          pid, p_owner, 'plan', pv, 6900 * p_slots, 'ZAR', '{"label":"Slot","duration_days":"30"}'::jsonb,
          p_status,
          case when p_status = 'complete' then 'fulfilled' else 'unfulfilled' end,
          'ozow',
          case when p_status = 'complete' then 'tx-' || pid::text else null end,
          case when p_status = 'complete' then now() - interval '5 days' else null end
        );
        insert into private.payment_lines(id, payment_id, line_number, plan_version_id, amount_cents, renews_entitlement_id, slot_count)
        values (lid, pid, 1, pv, 6900 * p_slots, p_renews, p_slots);
        return query select pid, lid;
      end$$;

      create or replace function vmtest.media(p_owner uuid, p_kind text, p_copies boolean default false) returns uuid language plpgsql as $$
      declare oid uuid := gen_random_uuid();
      begin
        insert into private.media_objects(id, owner_id, kind, object_key, converted_key, light_key, declared_bytes, size_bytes, sha256, mime, width, height, state)
        values (
          oid, p_owner, p_kind, 'media/' || oid,
          case when p_kind='video' and p_copies then 'media/' || oid || '.hd.mp4' end,
          case when p_kind='video' and p_copies then 'media/' || oid || '.light.mp4' end,
          2048, 2048, encode(sha256(convert_to(oid::text, 'UTF8')), 'hex'),
          case p_kind when 'video' then 'video/mp4' else 'image/jpeg' end, 800, 600, 'ready'
        );
        return oid;
      end$$;

      create or replace function vmtest.make_listing(
        p_owner uuid, p_ent uuid, p_title text, p_desc text, p_price bigint, p_city text, p_published interval default interval '10 days'
      ) returns uuid language plpgsql as $$
      declare pid uuid := gen_random_uuid();
      begin
        perform set_config('session_replication_role', 'replica', true);
        insert into private.posts(id, owner_id, kind, area, category_key, title, description, province_id, city_id, status, published_at, visible_until)
        values (pid, p_owner, 'listing', 'market', 'vehicles', p_title, p_desc, split_part(p_city, '_', 1), p_city, 'live', now() - p_published, now() + interval '25 days');
        perform set_config('session_replication_role', 'origin', true);
        insert into private.listing_details(post_id, price_mode, price_cents) values (pid, 'amount', p_price);
        insert into private.post_contacts(post_id, post_kind, channels) values (pid, 'listing', array['form']);
        if p_ent is not null then
          insert into private.post_activations(post_id, entitlement_id, owner_id) values (pid, p_ent, p_owner);
        end if;
        perform internal.write_post_projection(pid);
        return pid;
      end$$;
      create or replace function vmtest.seed_public_world(
        p_clean uuid, p_closed uuid, p_restricted uuid, p_lifted uuid, p_emergency uuid, p_member uuid, p_staff_a uuid, p_staff_b uuid
      ) returns jsonb language plpgsql as $$
      declare
        ev_act text;
        pl record;
        t_now timestamptz := date_trunc('milliseconds', now());

        e_ok uuid := gen_random_uuid();
        e_pending uuid := gen_random_uuid();
        e_tight_photo uuid := gen_random_uuid();
        e_ch1 uuid := gen_random_uuid();
        e_ch2 uuid := gen_random_uuid();
        pkg_ok uuid := gen_random_uuid();
        e_pkg1 uuid := gen_random_uuid();
        e_pkg2 uuid := gen_random_uuid();
        pkg_short uuid := gen_random_uuid();
        e_pkgs1 uuid := gen_random_uuid();
        e_pkgs2 uuid := gen_random_uuid();
        e_tk_slot uuid := gen_random_uuid();
        pkg_tk uuid := gen_random_uuid();
        e_tk_pkg uuid := gen_random_uuid();
        e_team_ok uuid := gen_random_uuid();
        e_team_bad uuid := gen_random_uuid();
        e_closed uuid := gen_random_uuid();
        e_lifted uuid := gen_random_uuid();
        e_emerg uuid := gen_random_uuid();

        p_toyota uuid; p_samsung uuid; p_bmw uuid; p_pending_pay uuid;
        p_dup_photo uuid; p_over_photo uuid; p_held uuid; p_unheld uuid;
        p_chain uuid; p_pkg_ok uuid; p_pkg_short1 uuid; p_pkg_short2 uuid; p_takeover uuid;
        p_team_ok uuid; p_team_bad uuid; p_closed_post uuid; p_lifted_post uuid; p_emerg_post uuid;
        p_ev_live uuid := gen_random_uuid();
        p_ev_ended uuid := gen_random_uuid();
        p_video_post uuid;
        p_reapproved uuid;

        case_rest uuid := gen_random_uuid();
        dec_rest uuid := gen_random_uuid();
        case_lift uuid := gen_random_uuid();
        dec_lift uuid := gen_random_uuid();
        case_emerg uuid := gen_random_uuid();
        dec_emerg uuid := gen_random_uuid();
        m_dup uuid; m_a uuid; m_b uuid; m_vid uuid; m_cov uuid;
      begin
        insert into private.account_closures(user_id, closed_at, evidence_delete_after)
        values (p_closed, t_now - interval '1 day', t_now - interval '1 day' + interval '90 days');

        perform set_config('session_replication_role', 'replica', true);
        insert into private.evidence_cases(id, subject_id, kind, status, version) values
          (case_rest, p_restricted, 'restriction', 'decided', 2),
          (case_lift, p_lifted, 'restriction', 'decided', 2),
          (case_emerg, p_emergency, 'restriction', 'open', 1);
        insert into private.decisions(id, case_id, action, payload, case_version, reviewed_snapshot, proposed_by, approved_by, approved_at, status, scope_kind) values
          (dec_rest, case_rest, 'restrict_account', '{}'::jsonb, 1, '[]'::jsonb, p_staff_a, p_staff_b, t_now - interval '1 day', 'approved', 'native'),
          (dec_lift, case_lift, 'restrict_account', '{}'::jsonb, 1, '[]'::jsonb, p_staff_a, p_staff_b, t_now - interval '2 days', 'approved', 'native'),
          (dec_emerg, case_emerg, 'restrict_account', '{}'::jsonb, 1, '[]'::jsonb, p_staff_a, null, null, 'proposed', 'native');
        insert into private.frontend_account_restrictions(decision_id, account_id, kind, reason, emergency, starts_at, ends_at, lifted_at, lifted_by, lift_reason) values
          (dec_lift, p_lifted, 'ban', 'Fixture restriction later lifted by staff.', false, t_now - interval '2 days', null, t_now - interval '1 hour', p_staff_b, 'cleared'),
          (dec_emerg, p_emergency, 'suspension', 'Fixture emergency suspension block active.', true, t_now - interval '1 hour', t_now + interval '2 days', null, null, null);
        perform set_config('session_replication_role', 'origin', true);

        insert into private.slot_packages(id, owner_id, term_days, slot_count) values
          (pkg_ok, p_clean, 30, 5),
          (pkg_short, p_clean, 30, 5),
          (pkg_tk, p_clean, 30, 5);

        select * into pl from vmtest.pay_line(p_clean, 'complete');
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at)
        values (e_ok, p_clean, 'retail_paid', pl.payment_id, pl.line_id, 'market', 20, 10, 1, t_now - interval '5 days', t_now + interval '25 days');

        select * into pl from vmtest.pay_line(p_clean, 'pending');
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at)
        values (e_pending, p_clean, 'retail_paid', pl.payment_id, pl.line_id, 'market', 2, 10, 1, t_now - interval '5 days', t_now + interval '25 days');

        select * into pl from vmtest.pay_line(p_clean, 'complete');
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at)
        values (e_tight_photo, p_clean, 'retail_paid', pl.payment_id, pl.line_id, 'market', 5, 1, 1, t_now - interval '5 days', t_now + interval '25 days');

        select * into pl from vmtest.pay_line(p_clean, 'complete');
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at)
        values (e_team_ok, p_clean, 'retail_paid', pl.payment_id, pl.line_id, 'market', 2, 10, 1, t_now - interval '5 days', t_now + interval '25 days');

        select * into pl from vmtest.pay_line(p_restricted, 'complete');
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at)
        values (e_team_bad, p_restricted, 'retail_paid', pl.payment_id, pl.line_id, 'market', 2, 10, 1, t_now - interval '5 days', t_now + interval '25 days');

        insert into private.entitlements(id, owner_id, source, granted_by, area, slot_capacity, max_photos, max_videos, starts_at, ends_at) values
          (e_closed, p_closed, 'staff_grant', p_staff_a, 'market', 2, 10, 1, t_now - interval '5 days', t_now + interval '25 days'),
          (e_lifted, p_lifted, 'staff_grant', p_staff_a, 'market', 2, 10, 1, t_now - interval '5 days', t_now + interval '25 days'),
          (e_emerg, p_emergency, 'staff_grant', p_staff_a, 'market', 2, 10, 1, t_now - interval '5 days', t_now + interval '25 days');
        insert into private.entitlement_members(entitlement_id, member_id, added_by) values
          (e_team_ok, p_member, p_clean),
          (e_team_bad, p_member, p_restricted);

        select * into pl from vmtest.pay_line(p_clean, 'complete');
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at)
        values (e_ch1, p_clean, 'retail_paid', pl.payment_id, pl.line_id, 'market', 1, 10, 1, t_now - interval '35 days', t_now - interval '2 days');
        select * into pl from vmtest.pay_line(p_clean, 'complete', e_ch1);
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at, slot_id, renews_entitlement_id)
        values (e_ch2, p_clean, 'retail_paid', pl.payment_id, pl.line_id, 'market', 1, 10, 1, t_now - interval '2 days', t_now + interval '28 days', e_ch1, e_ch1);

        select * into pl from vmtest.pay_line(p_clean, 'complete', null, 2);
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at, package_id)
        values (e_pkg1, p_clean, 'retail_paid', pl.payment_id, pl.line_id, 'market', 2, 10, 1, t_now - interval '32 days', t_now - interval '2 days', pkg_ok);
        select * into pl from vmtest.pay_line(p_clean, 'complete', null, 2);
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at, package_id)
        values (e_pkg2, p_clean, 'retail_paid', pl.payment_id, pl.line_id, 'market', 2, 10, 1, t_now - interval '2 days', t_now + interval '28 days', pkg_ok);

        select * into pl from vmtest.pay_line(p_clean, 'complete', null, 2);
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at, package_id)
        values (e_pkgs1, p_clean, 'retail_paid', pl.payment_id, pl.line_id, 'market', 2, 10, 1, t_now - interval '32 days', t_now - interval '2 days', pkg_short);
        select * into pl from vmtest.pay_line(p_clean, 'complete', null, 1);
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at, package_id)
        values (e_pkgs2, p_clean, 'retail_paid', pl.payment_id, pl.line_id, 'market', 1, 10, 1, t_now - interval '2 days', t_now + interval '28 days', pkg_short);

        select * into pl from vmtest.pay_line(p_clean, 'complete');
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at)
        values (e_tk_slot, p_clean, 'retail_paid', pl.payment_id, pl.line_id, 'market', 1, 10, 1, t_now - interval '31 days', t_now - interval '1 day');
        select * into pl from vmtest.pay_line(p_clean, 'complete', null, 4);
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at, package_id)
        values (e_tk_pkg, p_clean, 'retail_paid', pl.payment_id, pl.line_id, null, 4, 10, 1, t_now - interval '5 days', t_now + interval '35 days', pkg_tk);

        p_toyota := vmtest.make_listing(p_clean, e_ok, 'Toyota Hilux Double Cab', 'Clean white Toyota bakkie with full service history.', 35000000, 'gp_johannesburg', interval '2 hours');
        p_samsung := vmtest.make_listing(p_clean, e_ok, 'Samsung Galaxy S24 Ultra', 'Mint condition Samsung Galaxy phone with box and charger.', 1850000, 'wc_cape_town', interval '5 hours');
        p_bmw := vmtest.make_listing(p_clean, e_ok, 'BMW 320d M Sport', 'Fuel efficient diesel sedan in Durban.', 29000000, 'kzn_durban', interval '6 days');
        p_pending_pay := vmtest.make_listing(p_clean, e_pending, 'Unpaid Toyota Corolla', 'Should never be publicly visible.', 9000000, 'gp_johannesburg');

        p_dup_photo := vmtest.make_listing(p_clean, e_tight_photo, 'Reused Cover Photo Item', 'Same image reused across cover and gallery stays eligible.', 50000, 'gp_johannesburg');
        m_dup := vmtest.media(p_clean, 'image');
        insert into private.post_media(post_id, object_id, purpose, position) values
          (p_dup_photo, m_dup, 'cover', 0),
          (p_dup_photo, m_dup, 'gallery', 1);

        p_over_photo := vmtest.make_listing(p_clean, e_tight_photo, 'Over Photo Limit Item', 'Two distinct photos on a 1-photo grant must be excluded.', 60000, 'gp_johannesburg');
        m_a := vmtest.media(p_clean, 'image');
        m_b := vmtest.media(p_clean, 'image');
        insert into private.post_media(post_id, object_id, purpose, position) values
          (p_over_photo, m_a, 'cover', 0),
          (p_over_photo, m_b, 'gallery', 1);

        p_video_post := vmtest.make_listing(p_clean, e_ok, 'Toyota Fortuner Video Tour', 'Walkaround video tour included.', 41000000, 'gp_johannesburg', interval '10 days');
        m_cov := vmtest.media(p_clean, 'image');
        m_vid := vmtest.media(p_clean, 'video', true);
        insert into private.post_media(post_id, object_id, purpose, position) values
          (p_video_post, m_cov, 'cover', 0),
          (p_video_post, m_vid, 'video', 0);

        p_reapproved := vmtest.make_listing(p_clean, e_ok, 'Reapproved Listing', 'Previously approved so is_new is false.', 120000, 'gp_johannesburg', interval '1 hour');
        perform set_config('session_replication_role', 'replica', true);
        insert into private.moderation_log(post_id, staff_id, decision, post_revision, decided_at)
        values (p_reapproved, p_staff_a, 'approve', 1, t_now - interval '20 days');
        perform set_config('session_replication_role', 'origin', true);

        p_held := vmtest.make_listing(p_clean, e_ok, 'Held Listing', 'Active hold hides this post.', 75000, 'gp_johannesburg');
        p_unheld := vmtest.make_listing(p_clean, e_ok, 'Released Hold Listing', 'Released hold restores visibility.', 76000, 'gp_johannesburg');
        perform set_config('session_replication_role', 'replica', true);
        insert into private.frontend_content_holds(id, post_id, account_id, actor_id, reason, applied_at)
        values (gen_random_uuid(), p_held, p_clean, p_staff_a, 'Active fixture content hold.', t_now - interval '2 hours');
        insert into private.frontend_content_holds(id, post_id, account_id, actor_id, reason, applied_at, released_at, released_by, release_reason)
        values (gen_random_uuid(), p_unheld, p_clean, p_staff_a, 'Old fixture content hold.', t_now - interval '4 hours', t_now - interval '1 hour', p_staff_b, 'cleared');
        perform set_config('session_replication_role', 'origin', true);

        p_chain := vmtest.make_listing(p_clean, e_ch1, 'Renewed Individual Toyota', 'Bridged by individual renewal chain.', 21000000, 'gp_johannesburg');
        p_pkg_ok := vmtest.make_listing(p_clean, e_pkg1, 'Renewed Package Listing', 'Bridged by B4 package renewal.', 110000, 'gp_johannesburg');
        p_pkg_short1 := vmtest.make_listing(p_clean, e_pkgs1, 'Short Package Listing 1', 'Excluded because renewal capacity < posts.', 111000, 'gp_johannesburg');
        p_pkg_short2 := vmtest.make_listing(p_clean, e_pkgs1, 'Short Package Listing 2', 'Excluded because renewal capacity < posts.', 112000, 'gp_johannesburg');
        p_takeover := vmtest.make_listing(p_clean, e_tk_slot, 'Takeover Package Listing', 'Bridged by package takeover.', 113000, 'gp_johannesburg');

        p_team_ok := vmtest.make_listing(p_member, e_team_ok, 'Team Member Eligible Listing', 'Funded by clean owner.', 85000, 'gp_johannesburg');
        p_team_bad := vmtest.make_listing(p_member, e_team_bad, 'Team Member Restricted Funder', 'Funding owner is restricted.', 86000, 'gp_johannesburg');
        p_closed_post := vmtest.make_listing(p_closed, e_closed, 'Closed Account Listing', 'Owner closed account.', 87000, 'gp_johannesburg');
        p_lifted_post := vmtest.make_listing(p_lifted, e_lifted, 'Lifted Restriction Listing', 'Owner restriction was lifted.', 88000, 'gp_johannesburg');
        p_emerg_post := vmtest.make_listing(p_emergency, e_emerg, 'Emergency Restricted Listing', 'Owner has emergency restriction.', 89000, 'gp_johannesburg');

        select a.key into ev_act from private.category_activities a join private.categories c on c.key=a.category_key where a.category_key='events' and c.activity_required order by a.key limit 1;
        perform set_config('session_replication_role', 'replica', true);
        insert into private.posts(id, owner_id, kind, area, category_key, activity_key, title, description, province_id, city_id, status, published_at, visible_until) values
          (p_ev_live, p_clean, 'event', 'tourism_events', 'events', ev_act, 'Live Johannesburg Expo', 'Upcoming public event.', 'gp', 'gp_johannesburg', 'live', t_now - interval '3 days', t_now + interval '15 days'),
          (p_ev_ended, p_clean, 'event', 'tourism_events', 'events', ev_act, 'Ended Johannesburg Expo', 'Past event excluded.', 'gp', 'gp_johannesburg', 'live', t_now - interval '20 days', t_now - interval '1 day');
        perform set_config('session_replication_role', 'origin', true);
        insert into private.event_details(post_id, starts_at, ends_at, timezone) values
          (p_ev_live, t_now + interval '14 days', t_now + interval '15 days', 'Africa/Johannesburg'),
          (p_ev_ended, t_now - interval '2 days', t_now - interval '1 day', 'Africa/Johannesburg');
        insert into private.post_contacts(post_id, post_kind, channels) values
          (p_ev_live, 'event', array['form']),
          (p_ev_ended, 'event', array['form']);
        perform internal.write_post_projection(p_ev_live);
        perform internal.write_post_projection(p_ev_ended);

        return jsonb_build_object(
          'toyota', p_toyota, 'samsung', p_samsung, 'bmw', p_bmw, 'pending_pay', p_pending_pay,
          'dup_photo', p_dup_photo, 'over_photo', p_over_photo, 'held', p_held, 'unheld', p_unheld,
          'chain', p_chain, 'pkg_ok', p_pkg_ok, 'pkg_short1', p_pkg_short1, 'pkg_short2', p_pkg_short2,
          'takeover', p_takeover, 'team_ok', p_team_ok, 'team_bad', p_team_bad,
          'closed_post', p_closed_post, 'lifted_post', p_lifted_post, 'emerg_post', p_emerg_post,
          'ev_live', p_ev_live, 'ev_ended', p_ev_ended, 'video_post', p_video_post, 'reapproved', p_reapproved
        );
      end$$;
    `);

    const fx = json(
      `select vmtest.seed_public_world('${cleanOwner.id}','${closedOwner.id}','${restrictedOwner.id}','${liftedOwner.id}','${emergencyOwner.id}','${teamMember.id}','${staffA.id}','${staffB.id}');`
    );

    const searchQueries = [
      { name: "market_newest", req: { area: "market", limit: 48 } },
      { name: "exact_toyota", req: { q: "toyota", limit: 24 } },
      { name: "multi_samsung_galaxy", req: { q: "samsung galaxy", area: "market", limit: 24 } },
      { name: "fuzzy_typo", req: { q: "toyotz", limit: 24 } },
      { name: "short_term_bmw", req: { q: "bmw", limit: 24 } },
      { name: "zero_matches", req: { q: "zzzznothinghere", limit: 24 } },
      { name: "price_asc", req: { area: "market", sort: "price_asc", offset: 0, limit: 24 } },
      {
        name: "price_desc_offset",
        req: { area: "market", sort: "price_desc", offset: 3, limit: 5 },
      },
      {
        name: "all_areas_presentations",
        req: { limit: 48, presentation: true, frontend_presentation: true },
      },
    ];

    await check(
      "a paid grant on another account's payment stops the preflight and the update",
      () => {
        const grant = q(`
        with pl as (select * from vmtest.pay_line('${cleanOwner.id}', 'complete'))
        insert into private.entitlements(owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at)
        select '${teamMember.id}', 'retail_paid', pl.payment_id, pl.line_id, 'market', 1, 10, 1, now(), now() + interval '30 days' from pl
        returning id;`);
        const rows = preflight();
        assert.equal(rows.length, 2, JSON.stringify(rows));
        assert.match(rows[1][1], /^1 paid grant\(s\) belong to another account/);
        assert.match(fails(kit.step.sql, "55000"), /a paid grant belongs to another account/);
        q(`delete from private.entitlements where id = '${grant}';`);
        assert.equal(preflight().length, 1);
      }
    );

    const caaBefore = json(
      `select coalesce(jsonb_agg(id order by id), '[]'::jsonb) from private.current_account_access;`
    );
    const pepBefore = json(
      `select coalesce(jsonb_agg(id order by id), '[]'::jsonb) from private.public_eligible_posts;`
    );
    const searchBefore = {};
    for (const s of searchQueries) {
      searchBefore[s.name] = json(anon(`select api.search_post_cards(${sqlJsonb(s.req)});`));
    }

    await check("a role that is no superuser, as on the hosted database, may apply it", () => {
      // The test database's own role is a superuser, which hides the refusal.
      const load = /do \$load\$begin[\s\S]*?end\$load\$;/.exec(kit.step.sql)?.[0];
      const limit = /SET pg_trgm\.\S+ TO '[^']+'/.exec(kit.step.sql)?.[0];
      assert.ok(load && limit);
      assert.ok(kit.step.sql.indexOf(load) < kit.step.sql.indexOf(limit));
      const attempt = (first) => `begin;
        create role pbss_owner nologin;
        grant usage on schema extensions to pbss_owner;
        grant execute on function extensions.word_similarity(text, text) to pbss_owner;
        create schema pbss authorization pbss_owner;
        set local role pbss_owner;
        ${first}
        create function pbss.limited() returns integer language sql ${limit} as 'select 1';
        rollback;`;
      assert.match(fails(attempt(""), "42501"), /permission denied to set parameter/);
      q(attempt(load));
    });

    await applyAndProveRollback(kit, database, check, {
      label: LABEL,
      applied: APPLIED,
      notApplied: NOT_APPLIED,
    });

    await check("applied hashes, valid indexes, payment-owner FK, and unchanged grants", () => {
      assert.equal(bodyMd5(NEW_FN), NEW_FN_MD5, NEW_FN);
      assert.equal(viewMd5(NEW_VIEW), NEW_VIEW_MD5, NEW_VIEW);
      assert.deepEqual(executeGrants(json, [NEW_FN])[NEW_FN], {
        anon: false,
        authenticated: false,
        service_role: false,
      });
      assert.equal(
        q(
          "select count(*) from pg_constraint where conname = 'payments_id_owner_key' and conrelid = 'private.payments'::regclass;"
        ),
        "1"
      );
      assert.equal(
        q(
          "select count(*) from pg_constraint where conname = 'entitlements_payment_owner_fkey' and conrelid = 'private.entitlements'::regclass;"
        ),
        "1"
      );
      // Engine enforces payment-owner match: mismatched owner_id on retail_paid entitlement is rejected (23503).
      assert.match(
        fails(
          `do $$declare pl record; begin
            select * into pl from vmtest.pay_line('${cleanOwner.id}', 'complete');
            insert into private.entitlements(owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at)
            values ('${teamMember.id}', 'retail_paid', pl.payment_id, pl.line_id, 'market', 1, 10, 1, now(), now() + interval '30 days');
          end$$;`,
          "23503"
        ),
        /entitlements_payment_owner_fkey/
      );
      for (const [v, [, applied]] of Object.entries(VIEWS)) assert.equal(viewMd5(v), applied, v);
      for (const [fn, [, applied]] of Object.entries(FNS)) assert.equal(bodyMd5(fn), applied, fn);
      for (const idx of INDEXES) {
        assert.equal(
          q(`select i.indisvalid from pg_index i where i.indexrelid = to_regclass('${idx}');`),
          "t",
          idx
        );
      }
      const grants = executeGrants(json, Object.keys(FNS));
      const visitors = { anon: true, authenticated: true, service_role: false };
      for (const fn of Object.keys(FNS)) assert.deepEqual(grants[fn], visitors, fn);
      for (const v of [...Object.keys(VIEWS), NEW_VIEW]) {
        for (const role of ["anon", "authenticated", "service_role"]) {
          assert.equal(
            q(`select has_table_privilege('${role}', '${v}', 'SELECT');`),
            "f",
            `${role} ${v}`
          );
        }
      }
    });

    await check(
      "browse_eligible_posts shows exactly the posts of public_eligible_posts, which stays as it was",
      () => {
        const caaAfter = json(
          `select coalesce(jsonb_agg(id order by id), '[]'::jsonb) from private.current_account_access;`
        );
        assert.deepEqual(caaAfter, caaBefore);
        assert.ok(caaAfter.includes(cleanOwner.id));
        assert.ok(caaAfter.includes(liftedOwner.id));
        assert.ok(!caaAfter.includes(closedOwner.id));
        assert.ok(!caaAfter.includes(restrictedOwner.id));
        assert.ok(!caaAfter.includes(emergencyOwner.id));

        const pepRaw = json(
          `select coalesce(jsonb_agg(id order by id), '[]'::jsonb) from private.public_eligible_posts;`
        );
        assert.deepEqual(pepRaw, pepBefore);
        const browseRaw = json(
          `select coalesce(jsonb_agg(id order by id), '[]'::jsonb) from ${NEW_VIEW};`
        );
        assert.equal(new Set(browseRaw).size, browseRaw.length, `${NEW_VIEW} has duplicate ids`);
        assert.deepEqual(browseRaw, pepBefore);

        for (const expectedIn of [
          fx.toyota,
          fx.samsung,
          fx.bmw,
          fx.dup_photo,
          fx.unheld,
          fx.chain,
          fx.pkg_ok,
          fx.takeover,
          fx.team_ok,
          fx.lifted_post,
          fx.ev_live,
          fx.video_post,
          fx.reapproved,
        ]) {
          assert.ok(pepRaw.includes(expectedIn), `expected eligible: ${expectedIn}`);
        }
        for (const expectedOut of [
          fx.pending_pay,
          fx.over_photo,
          fx.held,
          fx.pkg_short1,
          fx.pkg_short2,
          fx.team_bad,
          fx.closed_post,
          fx.emerg_post,
          fx.ev_ended,
        ]) {
          assert.ok(!pepRaw.includes(expectedOut), `expected excluded: ${expectedOut}`);
        }
      }
    );

    await check(
      "search_post_cards matches pre-update byte-for-byte across all filters and >6 session calls",
      () => {
        const stripTimeDecayScore = (res) => ({
          ...res,
          items: res.items.map(({ score: _score, ...rest }) => rest),
        });
        for (const s of searchQueries) {
          const after = json(anon(`select api.search_post_cards(${sqlJsonb(s.req)});`));
          const before = searchBefore[s.name];
          if (before.sort === "relevance") {
            assert.deepEqual(stripTimeDecayScore(after), stripTimeDecayScore(before), s.name);
            for (let i = 0; i < before.items.length; i++) {
              assert.ok(
                Math.abs(Number(after.items[i].score) - Number(before.items[i].score)) < 0.001,
                `${s.name}[${i}] score drift: ${after.items[i].score} vs ${before.items[i].score}`
              );
            }
          } else {
            assert.deepEqual(after, before, s.name);
          }
        }
        assert.ok(searchBefore.exact_toyota.items.some((i) => i.id === fx.toyota));
        assert.ok(searchBefore.exact_toyota.items.some((i) => i.id === fx.chain));
        assert.ok(searchBefore.fuzzy_typo.items.some((i) => i.id === fx.toyota));
        assert.equal(searchBefore.multi_samsung_galaxy.items.length, 1);
        assert.equal(searchBefore.multi_samsung_galaxy.items[0].id, fx.samsung);
        assert.equal(searchBefore.short_term_bmw.items.length, 1);
        assert.equal(searchBefore.zero_matches.items.length, 0);

        const repeated = json(
          anon(
            `select jsonb_agg(r) from (
            select (api.search_post_cards('{"area":"market","limit":24}'::jsonb)->>'total')::int as r
            from generate_series(1, 8)
          ) x;`
          )
        );
        assert.equal(new Set(repeated).size, 1);
        assert.equal(repeated[0], searchBefore.market_newest.total);
      }
    );

    await check(
      "showroom_feed handles nudge=0, nudge=1 (video boost), is_new, and presentations",
      () => {
        const home = json(
          anon(
            `select api.showroom_feed('{"showroom":"home","presentation":true,"frontend_presentation":true}'::jsonb);`
          )
        );
        assert.equal(home.presentation_contract, "restored-public-v1");
        assert.ok(home.items.length > 0 && home.items.length <= 15);
        const toyotaItem = home.items.find((i) => i.id === fx.toyota);
        const reapprovedItem = home.items.find((i) => i.id === fx.reapproved);
        if (toyotaItem) assert.equal(toyotaItem.is_new, true);
        if (reapprovedItem) assert.equal(reapprovedItem.is_new, false);

        q(`
        insert into private.post_activity_days(post_id, day, showroom_home, showroom_market)
        select id, (now() at time zone 'Africa/Johannesburg')::date - 1, 5, 5
        from private.public_eligible_posts;
      `);
        const marketWithNudge = json(
          anon(
            `select api.showroom_feed('{"showroom":"market","province":"gp","city":"gp_johannesburg"}'::jsonb);`
          )
        );
        assert.ok(marketWithNudge.items.length > 0 && marketWithNudge.items.length <= 7);
        const vidCard = marketWithNudge.items.find((i) => i.id === fx.video_post);
        if (vidCard) assert.equal(vidCard.preview.video_light, true);
      }
    );

    await check("random slot worlds: both rules show the same posts", () => {
      q(RANDOM_SLOTS_SQL);
      const owners = Array.from({ length: 12 }, (_, i) => world.user(`pbss-random-${i}`).id);
      // One transaction a world, so each starts from freshly counted tables.
      q(`create table vmtest.compared(shown bigint, bridged bigint, different bigint);
        do $$
        begin
          for w in 1..30 loop
            perform vmtest.random_slots('{${owners.join(",")}}'::uuid[], w / 100.0);
            analyze private.posts, private.entitlements, private.post_activations, private.post_media, private.payments;
            insert into vmtest.compared
              select (select count(*) from private.public_eligible_posts),
                (select count(*) from private.public_eligible_posts o join private.post_activations a on a.post_id = o.id and a.released_at is null
                  join private.entitlements e on e.id = a.entitlement_id where e.ends_at <= statement_timestamp()),
                (select count(*) from (select id from private.public_eligible_posts except all select id from ${NEW_VIEW}) x)
                + (select count(*) from (select id from ${NEW_VIEW} except all select id from private.public_eligible_posts) x);
            commit;
          end loop;
        end$$;`);
      const totals = json(`
        select jsonb_build_object('worlds', count(*), 'shown', sum(shown), 'bridged', sum(bridged), 'different', sum(different)) from vmtest.compared;`);
      assert.equal(totals.worlds, 30);
      assert.equal(totals.different, 0, JSON.stringify(totals));
      // The worlds really show posts, some kept on by a renewal or a package.
      assert.ok(totals.shown > 300 && totals.bridged > 20, JSON.stringify(totals));
    });

    await check("preflight after the update: applied", () => {
      const [summary, ...problems] = preflight();
      assert.deepEqual(problems, []);
      assert.match(summary[1], APPLIED);
    });

    applySteps(database, steps.slice(index + 1));
  }
);
