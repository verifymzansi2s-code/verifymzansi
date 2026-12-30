#!/usr/bin/env node
// Behaviour checks for 20261228020000_owner_reads_set_based_slots.sql:
// set-based owner slot resolution (internal.owner_posts_shown_until) and
// tightened owner reads (dashboard, my posts lists v1/v2, single post v1/v2).
//
//   node --import tsx scripts/test-foundation-owner-reads-set-based.mjs
//
// Needs a local Docker daemon; it takes no connection settings at all.
import assert from "node:assert/strict";
import { executeGrants } from "./lib/foundation-sql-checks.mjs";
import { applySteps } from "./lib/foundation-sql-lint.mjs";
import {
  applyAndProveRollback,
  checkPreflightBeforeApply,
  functionBodyMd5,
  runTwoAdminUpdateCheck,
} from "./lib/foundation-staff-payment-world.mjs";
import { RANDOM_SLOTS_SQL } from "./lib/foundation-random-slots.mjs";

const UPDATE = "20261228020000_owner_reads_set_based_slots.sql";
const NEW_FN = "internal.owner_posts_shown_until(uuid,uuid[])";
const NEW_FN_MD5 = "d8959b84f9eb83edfa65a6a06de4d1c9";
const REPLACED = {
  "internal.restored_owner_dashboard()": [
    "4cb73c7807cd77515c61c0f6035c58f1",
    "600a83a6c29b31068545622035460b05",
  ],
  "internal.list_my_frontend_posts_v2(text,text,integer,integer)": [
    "548b7a481eaf20053bb99520b383e170",
    "2d6560b0aeb49cbfafe8cc7d0a15579f",
  ],
  "internal.list_my_frontend_posts(text,text,integer,integer)": [
    "988ffa338d5738cc8ed5f416cf0f4713",
    "8a01f8cc1363fb84cf26870f72bf8bfa",
  ],
  "internal.frontend_owner_post(uuid,uuid)": [
    "e30bfe43996087f4ad9fdd0c046db212",
    "6c3481533d6a4de76be8cf968e7b34d7",
  ],
  "internal.frontend_owner_post_v2(uuid,uuid)": [
    "86c907f155298df57bc14d63f77f6d83",
    "e3f9c5e73460719fcf23e3b2d216a459",
  ],
};
const LABEL = "owner reads set-based slots";
const NOT_APPLIED = /^owner reads set-based slots: update not applied; live posts: \d+$/;
const APPLIED = /^owner reads set-based slots: already applied; live posts: \d+$/;

const stripGeneratedAt = (dash) => {
  const copy = { ...dash };
  delete copy.generated_at;
  return copy;
};

await runTwoAdminUpdateCheck(
  { update: UPDATE, label: "orsb", title: "Owner reads set-based slots" },
  async ({ database, check, kit, world }) => {
    const { q, json, member, steps, index } = kit;
    const bodyMd5 = (sig) => functionBodyMd5(kit, sig);

    await check("before the update: reviewed function bodies and new helper absent", () => {
      assert.equal(bodyMd5(NEW_FN), "missing");
      for (const [sig, [reviewed]] of Object.entries(REPLACED)) {
        assert.equal(bodyMd5(sig), reviewed, sig);
      }
    });

    await checkPreflightBeforeApply(kit, database, check, {
      label: LABEL,
      signatures: Object.keys(REPLACED),
      notApplied: NOT_APPLIED,
      rows: 2,
    });

    const owner = world.user("orsb-owner");
    const teamBoss = world.user("orsb-boss");

    q(`
      create or replace function vmtest.pay_line(
        p_owner uuid, p_label text, p_days integer, p_renews uuid default null, p_slots integer default 1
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
          pid, p_owner, 'plan', pv, 6900 * p_slots, 'ZAR',
          jsonb_build_object('label', p_label, 'duration_days', p_days::text),
          'complete', 'fulfilled', 'ozow', 'tx-' || pid::text, now() - interval '10 days'
        );
        insert into private.payment_lines(id, payment_id, line_number, plan_version_id, amount_cents, renews_entitlement_id, slot_count)
        values (lid, pid, 1, pv, 6900 * p_slots, p_renews, p_slots);
        return query select pid, lid;
      end$$;

      create or replace function vmtest.media(p_owner uuid, p_kind text) returns uuid language plpgsql as $$
      declare oid uuid := gen_random_uuid();
      begin
        insert into private.media_objects(id, owner_id, kind, object_key, declared_bytes, size_bytes, sha256, mime, width, height, state)
        values (
          oid, p_owner, p_kind, 'media/' || oid, 2048, 2048,
          encode(sha256(convert_to(oid::text, 'UTF8')), 'hex'),
          case p_kind when 'video' then 'video/mp4' else 'image/jpeg' end,
          800, 600, 'ready'
        );
        return oid;
      end$$;

      create or replace function vmtest.seed_owner_world(p_owner uuid, p_boss uuid) returns jsonb language plpgsql as $$
      declare
        pl record;
        e_active uuid := gen_random_uuid();
        e_expiring uuid := gen_random_uuid();
        e_chain1 uuid := gen_random_uuid();
        e_chain2 uuid := gen_random_uuid();
        e_chain3 uuid := gen_random_uuid();
        pkg_ok uuid := gen_random_uuid();
        e_pkg_ok1 uuid := gen_random_uuid();
        e_pkg_ok2 uuid := gen_random_uuid();
        pkg_short uuid := gen_random_uuid();
        e_pkg_short1 uuid := gen_random_uuid();
        e_pkg_short2 uuid := gen_random_uuid();
        e_takeover_slot uuid := gen_random_uuid();
        pkg_takeover uuid := gen_random_uuid();
        e_takeover_pkg uuid := gen_random_uuid();
        e_team uuid := gen_random_uuid();

        p_active uuid := gen_random_uuid();
        p_expiring uuid := gen_random_uuid();
        p_chain uuid := gen_random_uuid();
        p_pkg_ok uuid := gen_random_uuid();
        p_pkg_short1 uuid := gen_random_uuid();
        p_pkg_short2 uuid := gen_random_uuid();
        p_takeover uuid := gen_random_uuid();
        p_rejected uuid := gen_random_uuid();
        p_pending uuid := gen_random_uuid();
        p_edit uuid := gen_random_uuid();
        p_biz uuid := gen_random_uuid();
        p_tbiz uuid := gen_random_uuid();
        p_ev uuid := gen_random_uuid();
        p_ev_exp uuid := gen_random_uuid();

        ev_act text;
        biz_cat text; biz_act text;
        tbiz_cat text; tbiz_act text;
        m_cov uuid; m_gal uuid; m_vid uuid; m_logo uuid;
        t_now timestamptz := date_trunc('milliseconds', now());
      begin
        -- Packages
        insert into private.slot_packages(id, owner_id, term_days, slot_count) values
          (pkg_ok, p_owner, 30, 5),
          (pkg_short, p_owner, 30, 5),
          (pkg_takeover, p_owner, 30, 5);

        -- 1. Regular active retail_paid slot
        select * into pl from vmtest.pay_line(p_owner, 'Monthly Market Slot', 30);
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at)
        values (e_active, p_owner, 'retail_paid', pl.payment_id, pl.line_id, 'market', 1, 10, 1, t_now - interval '5 days', t_now + interval '25 days');

        -- 2. Expiring (< 7 days) staff slot
        insert into private.entitlements(id, owner_id, source, granted_by, area, slot_capacity, max_photos, max_videos, starts_at, ends_at)
        values (e_expiring, p_owner, 'staff_grant', p_owner, 'market', 2, 10, 1, t_now - interval '26 days', t_now + interval '3 days');

        -- 3. Multi-hop individual renewal chain (3 periods; root has slot_id=null, renewals point to root)
        select * into pl from vmtest.pay_line(p_owner, 'Chain Period 1', 30);
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at)
        values (e_chain1, p_owner, 'retail_paid', pl.payment_id, pl.line_id, 'market', 1, 10, 1, t_now - interval '35 days', t_now - interval '5 days');

        select * into pl from vmtest.pay_line(p_owner, 'Chain Period 2', 30, e_chain1);
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at, slot_id, renews_entitlement_id)
        values (e_chain2, p_owner, 'retail_paid', pl.payment_id, pl.line_id, 'market', 1, 10, 1, t_now - interval '5 days', t_now + interval '25 days', e_chain1, e_chain1);

        select * into pl from vmtest.pay_line(p_owner, 'Chain Period 3', 30, e_chain2);
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at, slot_id, renews_entitlement_id)
        values (e_chain3, p_owner, 'retail_paid', pl.payment_id, pl.line_id, 'market', 1, 10, 1, t_now + interval '25 days', t_now + interval '55 days', e_chain1, e_chain2);

        -- 4. B4 package with sufficient renewal capacity (1 post, renewal has 3 places)
        select * into pl from vmtest.pay_line(p_owner, 'Package 5 Slots', 30, null, 3);
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at, package_id)
        values (e_pkg_ok1, p_owner, 'retail_paid', pl.payment_id, pl.line_id, 'market', 3, 10, 1, t_now - interval '32 days', t_now - interval '2 days', pkg_ok);

        select * into pl from vmtest.pay_line(p_owner, 'Package 5 Renewal', 30, null, 3);
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at, package_id)
        values (e_pkg_ok2, p_owner, 'retail_paid', pl.payment_id, pl.line_id, 'market', 3, 10, 1, t_now - interval '2 days', t_now + interval '28 days', pkg_ok);

        -- 5. B4 package with INSUFFICIENT renewal capacity (2 posts, renewal only has 1 place)
        select * into pl from vmtest.pay_line(p_owner, 'Package Short Orig', 30, null, 2);
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at, package_id)
        values (e_pkg_short1, p_owner, 'retail_paid', pl.payment_id, pl.line_id, 'market', 2, 10, 1, t_now - interval '32 days', t_now - interval '2 days', pkg_short);

        select * into pl from vmtest.pay_line(p_owner, 'Package Short Renewal', 30, null, 1);
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at, package_id)
        values (e_pkg_short2, p_owner, 'retail_paid', pl.payment_id, pl.line_id, 'market', 1, 10, 1, t_now - interval '2 days', t_now + interval '28 days', pkg_short);

        -- 6. Expired Individual retail_paid slot eligible for package takeover
        select * into pl from vmtest.pay_line(p_owner, 'Old Individual Slot', 30);
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at)
        values (e_takeover_slot, p_owner, 'retail_paid', pl.payment_id, pl.line_id, 'market', 1, 10, 1, t_now - interval '31 days', t_now - interval '1 day');

        select * into pl from vmtest.pay_line(p_owner, 'Takeover Package', 30, null, 5);
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at, package_id)
        values (e_takeover_pkg, p_owner, 'retail_paid', pl.payment_id, pl.line_id, null, 5, 10, 1, t_now - interval '5 days', t_now + interval '40 days', pkg_takeover);

        -- 7. Team boss's shared retail_paid entitlement
        select * into pl from vmtest.pay_line(p_boss, 'Shared Team Plan', 180, null, 2);
        insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, area, slot_capacity, max_photos, max_videos, starts_at, ends_at)
        values (e_team, p_boss, 'retail_paid', pl.payment_id, pl.line_id, 'business', 2, 10, 1, t_now - interval '3 days', t_now + interval '177 days');
        insert into private.entitlement_members(entitlement_id, member_id, added_by)
        values (e_team, p_owner, p_boss);

        perform set_config('session_replication_role', 'replica', true);
        -- Listings
        insert into private.posts(id, owner_id, kind, area, category_key, title, description, province_id, city_id, status, published_at, visible_until)
        values
          (p_active, p_owner, 'listing', 'market', 'other_items', 'Active Listing', 'A complete fixture listing description.', 'gp', 'gp_johannesburg', 'live', t_now - interval '4 days', t_now + interval '25 days'),
          (p_expiring, p_owner, 'listing', 'market', 'other_items', 'Expiring Listing', 'A complete fixture listing description.', 'gp', 'gp_johannesburg', 'live', t_now - interval '25 days', t_now + interval '3 days'),
          (p_chain, p_owner, 'listing', 'market', 'other_items', 'Renewed Chain Listing', 'A complete fixture listing description.', 'gp', 'gp_johannesburg', 'live', t_now - interval '30 days', t_now - interval '5 days'),
          (p_pkg_ok, p_owner, 'listing', 'market', 'other_items', 'Pkg Renewed Listing', 'A complete fixture listing description.', 'gp', 'gp_johannesburg', 'live', t_now - interval '30 days', t_now - interval '2 days'),
          (p_pkg_short1, p_owner, 'listing', 'market', 'other_items', 'Pkg Short Listing 1', 'A complete fixture listing description.', 'gp', 'gp_johannesburg', 'live', t_now - interval '30 days', t_now - interval '2 days'),
          (p_pkg_short2, p_owner, 'listing', 'market', 'other_items', 'Pkg Short Listing 2', 'A complete fixture listing description.', 'gp', 'gp_johannesburg', 'live', t_now - interval '30 days', t_now - interval '2 days'),
          (p_takeover, p_owner, 'listing', 'market', 'other_items', 'Takeover Listing', 'A complete fixture listing description.', 'gp', 'gp_johannesburg', 'live', t_now - interval '29 days', t_now - interval '1 day'),
          (p_rejected, p_owner, 'listing', 'market', 'other_items', 'Rejected Listing', 'A complete fixture listing description.', 'gp', 'gp_johannesburg', 'rejected', null, null),
          (p_pending, p_owner, 'listing', 'market', 'other_items', 'Pending Listing', 'A complete fixture listing description.', 'gp', 'gp_johannesburg', 'pending_moderation', null, null);

        insert into private.listing_details(post_id, price_mode, price_cents)
        select id, 'amount', 25000 from unnest(array[p_active, p_expiring, p_chain, p_pkg_ok, p_pkg_short1, p_pkg_short2, p_takeover, p_rejected, p_pending]) id;
        insert into private.post_contacts(post_id, post_kind, channels)
        select id, 'listing', array['form'] from unnest(array[p_active, p_expiring, p_chain, p_pkg_ok, p_pkg_short1, p_pkg_short2, p_takeover, p_rejected, p_pending]) id;

        insert into private.post_activations(post_id, entitlement_id, owner_id) values
          (p_active, e_active, p_owner),
          (p_expiring, e_expiring, p_owner),
          (p_chain, e_chain1, p_owner),
          (p_pkg_ok, e_pkg_ok1, p_owner),
          (p_pkg_short1, e_pkg_short1, p_owner),
          (p_pkg_short2, e_pkg_short1, p_owner),
          (p_takeover, e_takeover_slot, p_owner),
          (p_pending, e_expiring, p_owner);

        -- Pending edit on p_active + media + presentation
        insert into private.posts(id, owner_id, kind, area, category_key, title, description, province_id, city_id, status, edit_of)
        values (p_edit, p_owner, 'listing', 'market', 'other_items', 'Active Listing Edited', 'Updated fixture listing description.', 'gp', 'gp_johannesburg', 'draft', p_active);

        m_cov := vmtest.media(p_owner, 'image');
        m_gal := vmtest.media(p_owner, 'image');
        m_vid := vmtest.media(p_owner, 'video');
        m_logo := vmtest.media(p_owner, 'image');
        insert into private.post_media(post_id, object_id, purpose, position) values
          (p_active, m_cov, 'cover', 0),
          (p_active, m_gal, 'gallery', 1),
          (p_active, m_vid, 'video', 0);
        insert into private.post_presentations(post_id, data, contacts)
        values (p_active, '{"badge":"verified"}'::jsonb, '{"phone":"0821112222"}'::jsonb);
        insert into private.post_presentation_media(post_id, object_id, purpose, position)
        values (p_active, m_logo, 'logo', 0);

        -- Business + Tourism business
        select c.category_key into biz_cat from private.post_category_contracts c where c.kind='business' and c.area='business' order by c.category_key limit 1;
        select a.key into biz_act from private.category_activities a join private.categories c on c.key=a.category_key where a.category_key=biz_cat and c.activity_required order by a.key limit 1;
        select c.category_key into tbiz_cat from private.post_category_contracts c where c.kind='business' and c.area='tourism_events' order by c.category_key limit 1;
        select a.key into tbiz_act from private.category_activities a join private.categories c on c.key=a.category_key where a.category_key=tbiz_cat and c.activity_required order by a.key limit 1;

        insert into private.posts(id, owner_id, kind, area, category_key, activity_key, title, description, province_id, city_id, status, published_at, visible_until)
        values
          (p_biz, p_owner, 'business', 'business', biz_cat, biz_act, 'Owner Business', 'A complete business fixture description.', 'gp', 'gp_johannesburg', 'live', t_now - interval '2 days', t_now + interval '30 days'),
          (p_tbiz, p_owner, 'business', 'tourism_events', tbiz_cat, tbiz_act, 'Owner Tourism Biz', 'A complete tourism business fixture description.', 'wc', 'wc_cape_town', 'live', t_now - interval '2 days', t_now + interval '30 days');
        insert into private.business_details(post_id, business_type) values (p_biz, 'standalone_shop'), (p_tbiz, 'standalone_shop');
        insert into private.post_activations(post_id, entitlement_id, owner_id) values (p_biz, e_team, p_owner);

        -- Events (normal live + expiring within 48h)
        select a.key into ev_act from private.category_activities a join private.categories c on c.key=a.category_key where a.category_key='events' and c.activity_required order by a.key limit 1;
        insert into private.posts(id, owner_id, kind, area, category_key, activity_key, title, description, province_id, city_id, status, published_at, visible_until)
        values
          (p_ev, p_owner, 'event', 'tourism_events', 'events', ev_act, 'Future Event', 'A complete event fixture description.', 'gp', 'gp_johannesburg', 'live', t_now - interval '1 day', t_now + interval '10 days'),
          (p_ev_exp, p_owner, 'event', 'tourism_events', 'events', ev_act, 'Soon Event', 'A complete event fixture description.', 'gp', 'gp_johannesburg', 'live', t_now - interval '1 day', t_now + interval '24 hours');
        insert into private.event_details(post_id, starts_at, ends_at, timezone) values
          (p_ev, t_now + interval '9 days', t_now + interval '10 days', 'Africa/Johannesburg'),
          (p_ev_exp, t_now + interval '12 hours', t_now + interval '24 hours', 'Africa/Johannesburg');
        insert into private.post_contacts(post_id, post_kind, channels) values
          (p_ev, 'event', array['form']),
          (p_ev_exp, 'event', array['form']);

        perform set_config('session_replication_role', 'origin', true);
        -- Enquiry
        insert into private.enquiries(request_id, post_id, owner_id, buyer_name, buyer_email, email_confirmed, message, status, created_at, retain_until)
        values (gen_random_uuid(), p_active, p_owner, 'Buyer One', 'buyer@example.com', true, 'Is this still available?', 'new', t_now, t_now + interval '1 year');

        return jsonb_build_object(
          'active', p_active, 'expiring', p_expiring, 'chain', p_chain,
          'pkg_ok', p_pkg_ok, 'pkg_short1', p_pkg_short1, 'pkg_short2', p_pkg_short2,
          'takeover', p_takeover, 'rejected', p_rejected, 'pending', p_pending,
          'biz', p_biz, 'tbiz', p_tbiz, 'ev', p_ev, 'ev_exp', p_ev_exp
        );
      end$$;
    `);

    const fx = json(`select vmtest.seed_owner_world('${owner.id}', '${teamBoss.id}');`);

    const dashBefore = stripGeneratedAt(json(member(owner, `select api.get_my_dashboard();`)));
    const listListingsV2Before = json(
      member(owner, `select api.list_my_frontend_posts_v2('listing', null, 100, 0);`)
    );
    const listListingsV1Before = json(
      member(owner, `select api.list_my_frontend_posts('listing', null, 100, 0);`)
    );
    const listBizBefore = json(
      member(owner, `select api.list_my_frontend_posts_v2('business', null, 100, 0);`)
    );
    const listEvBefore = json(
      member(owner, `select api.list_my_frontend_posts_v2('event', null, 100, 0);`)
    );
    const singleBefore = {};
    for (const [k, pid] of Object.entries(fx)) {
      singleBefore[k] = {
        v1: json(member(owner, `select api.get_my_frontend_post('${pid}');`)),
        v2: json(member(owner, `select api.get_my_frontend_post_v2('${pid}');`)),
      };
    }

    await applyAndProveRollback(kit, database, check, {
      label: LABEL,
      applied: APPLIED,
      notApplied: NOT_APPLIED,
    });

    await check("function bodies match applied hashes and grants stay unchanged", () => {
      assert.equal(bodyMd5(NEW_FN), NEW_FN_MD5, NEW_FN);
      for (const [sig, [, applied]] of Object.entries(REPLACED)) {
        assert.equal(bodyMd5(sig), applied, sig);
      }
      const grants = executeGrants(json, [NEW_FN, ...Object.keys(REPLACED)]);
      const none = { anon: false, authenticated: false, service_role: false };
      const authOnly = { anon: false, authenticated: true, service_role: false };
      assert.deepEqual(grants[NEW_FN], none);
      assert.deepEqual(grants["internal.frontend_owner_post(uuid,uuid)"], none);
      assert.deepEqual(grants["internal.frontend_owner_post_v2(uuid,uuid)"], none);
      assert.deepEqual(grants["internal.restored_owner_dashboard()"], authOnly);
      assert.deepEqual(
        grants["internal.list_my_frontend_posts_v2(text,text,integer,integer)"],
        authOnly
      );
      assert.deepEqual(
        grants["internal.list_my_frontend_posts(text,text,integer,integer)"],
        authOnly
      );
    });

    await check("owner_posts_shown_until matches post_shown_until for every slot shape", () => {
      const diffsAll = json(`
        select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'old', old_su, 'new', s.shown_until)), '[]'::jsonb)
        from private.posts p
        left join internal.owner_posts_shown_until('${owner.id}') s on s.post_id = p.id
        cross join lateral (select internal.post_shown_until(p.id, p.kind, p.visible_until) as old_su) o
        where p.owner_id = '${owner.id}' and p.edit_of is null
          and s.shown_until is distinct from o.old_su;
      `);
      assert.deepEqual(diffsAll, []);

      const subset = [fx.active, fx.chain, fx.pkg_ok, fx.pkg_short1, fx.takeover, fx.ev];
      const diffsSubset = json(`
        select coalesce(jsonb_agg(jsonb_build_object('id', p.id, 'old', old_su, 'new', s.shown_until)), '[]'::jsonb)
        from private.posts p
        left join internal.owner_posts_shown_until('${owner.id}', array[${subset.map((id) => `'${id}'::uuid`).join(",")}]) s on s.post_id = p.id
        cross join lateral (select internal.post_shown_until(p.id, p.kind, p.visible_until) as old_su) o
        where p.id = any(array[${subset.map((id) => `'${id}'::uuid`).join(",")}])
          and s.shown_until is distinct from o.old_su;
      `);
      assert.deepEqual(diffsSubset, []);
    });

    await check(
      "dashboard, post lists v1/v2, and single post reads match pre-update output byte-for-byte",
      () => {
        const dashAfter = stripGeneratedAt(json(member(owner, `select api.get_my_dashboard();`)));
        assert.deepEqual(dashAfter, dashBefore);
        assert.equal(dashAfter.counts.active_listings, 5);
        assert.equal(dashAfter.counts.expiring_listings, 1);
        assert.equal(dashAfter.counts.active_events, 2);
        assert.equal(dashAfter.counts.expiring_events, 1);
        assert.equal(dashAfter.counts.rejected_listings, 1);
        assert.equal(dashAfter.counts.pending_listings, 1);
        assert.ok(dashAfter.paid_plans.some((pl) => pl.label === "Shared Team Plan"));
        assert.ok(dashAfter.paid_plans.some((pl) => pl.label === "Monthly Market Slot"));

        assert.deepEqual(
          json(member(owner, `select api.list_my_frontend_posts_v2('listing', null, 100, 0);`)),
          listListingsV2Before
        );
        assert.deepEqual(
          json(member(owner, `select api.list_my_frontend_posts('listing', null, 100, 0);`)),
          listListingsV1Before
        );
        assert.deepEqual(
          json(member(owner, `select api.list_my_frontend_posts_v2('business', null, 100, 0);`)),
          listBizBefore
        );
        assert.deepEqual(
          json(member(owner, `select api.list_my_frontend_posts_v2('event', null, 100, 0);`)),
          listEvBefore
        );

        for (const [k, pid] of Object.entries(fx)) {
          assert.deepEqual(
            json(member(owner, `select api.get_my_frontend_post('${pid}');`)),
            singleBefore[k].v1,
            `v1 ${k}`
          );
          assert.deepEqual(
            json(member(owner, `select api.get_my_frontend_post_v2('${pid}');`)),
            singleBefore[k].v2,
            `v2 ${k}`
          );
        }
      }
    );

    await check("random slot worlds: both rules give every post the same end", () => {
      q(RANDOM_SLOTS_SQL);
      const owners = Array.from({ length: 12 }, (_, i) => world.user(`orsb-random-${i}`).id);
      // One transaction a world, so each starts from freshly counted tables.
      q(`create table vmtest.compared(posts bigint, bridged bigint, different bigint);
        do $$
        begin
          for w in 1..30 loop
            perform vmtest.random_slots('{${owners.join(",")}}'::uuid[], w / 100.0);
            insert into vmtest.compared
              select count(*), count(*) filter (where o.shown_until > e.ends_at),
                count(*) filter (where s.shown_until is distinct from o.shown_until)
              from private.posts p
              cross join lateral (select internal.post_shown_until(p.id, p.kind, p.visible_until) as shown_until) o
              left join lateral (select x.shown_until from internal.owner_posts_shown_until(p.owner_id) x where x.post_id = p.id) s on true
              left join private.post_activations a on a.post_id = p.id and a.released_at is null
              left join private.entitlements e on e.id = a.entitlement_id;
            commit;
          end loop;
        end$$;`);
      const totals = json(`
        select jsonb_build_object('worlds', count(*), 'posts', sum(posts), 'bridged', sum(bridged), 'different', sum(different)) from vmtest.compared;`);
      assert.equal(totals.worlds, 30);
      assert.equal(totals.different, 0, JSON.stringify(totals));
      // The worlds really contain posts kept on by a renewal or a package.
      assert.ok(totals.posts > 2000 && totals.bridged > 50, JSON.stringify(totals));
    });

    await check("preflight after the update: applied", () => {
      const [summary, ...problems] = kit.preflight();
      assert.deepEqual(problems, []);
      assert.match(summary[1], APPLIED);
    });

    applySteps(database, steps.slice(index + 1));
  }
);
