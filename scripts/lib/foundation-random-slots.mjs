// A random world of slots for behaviour checks that compare a faster read with
// the rule it replaces: grants of every source and status, renewals, packages
// and their renewals, team members, payments of every status, posts, photos,
// videos, holds and accounts that may not be shown. Synthetic rows only, in the
// throwaway database of the SQL lint gate.

/**
 * Creates vmtest.random_slots(owners, seed), which clears the slot tables and
 * writes a new random world for those accounts. Rows are written with triggers
 * off, so states a command would not normally produce are covered too; check
 * constraints and unique indexes still hold, and a payment always belongs to
 * its grant's owner. Plans, edits and foreign keys to records a read never
 * looks at are not made.
 */
export const RANDOM_SLOTS_SQL = `
create or replace function vmtest.random_slots(p_owners uuid[], p_seed double precision)
returns void language plpgsql as $$
declare
  n integer := cardinality(p_owners); g record; pay uuid; pkg uuid; ent uuid; pid uuid; img uuid; who uuid;
  st text; shape integer; src text; s timestamptz; e timestamptz; base record; purposes text;
begin
  perform setseed(p_seed);
  set local session_replication_role = replica;
  delete from private.frontend_content_holds; delete from private.post_media; delete from private.post_activations;
  delete from private.entitlement_members; delete from private.entitlements; delete from private.payment_lines;
  delete from private.payments; delete from private.slot_packages; delete from private.event_details;
  delete from private.posts; delete from private.media_objects; delete from private.account_closures;
  delete from private.frontend_account_restrictions;
  update auth.users set banned_until = null, deleted_at = null where id = any(p_owners);
  for i in 1..n loop
    if random() < 0.08 then
      insert into private.account_closures(user_id, closed_at, evidence_delete_after)
        values (p_owners[i], now() - interval '1 day', now() + interval '89 days');
    end if;
    if random() < 0.08 then
      update auth.users set banned_until = now() + (case when random() < 0.5 then 1 else -1 end) * interval '1 day' where id = p_owners[i];
    end if;
    if random() < 0.08 then
      insert into private.frontend_account_restrictions(decision_id, account_id, kind, reason, emergency, starts_at, ends_at)
        values (gen_random_uuid(), p_owners[i], 'suspension', 'Synthetic emergency restriction for a comparison.', true,
          now() - interval '3 days', now() + (case when random() < 0.5 then 1 else -1 end) * interval '1 day');
    end if;
    for k in 1..(3 + floor(random() * 6))::integer loop
      -- 0-2 single slot, 3-5 renewal of an earlier slot, 6-7 package, 8-9 package renewal.
      shape := floor(random() * 10); pkg := null;
      select null::uuid as id, null::uuid as chain, null::uuid as package_id, null::timestamptz as ends_at into base;
      src := case when shape > 2 or random() < 0.6 then 'retail_paid'
        else (array['staff_grant', 'free_credit', 'intro_trial'])[1 + floor(random() * 3)::integer] end;
      s := now() + make_interval(hours => (case when random() < 0.5 then -70 else -36 end * 24 * random())::integer
        - case when random() < 0.5 then 24 * 24 else 0 end);
      if shape in (3, 4, 5) then
        select x.id, coalesce(x.slot_id, x.id) as chain, null::uuid as package_id, x.ends_at into base from private.entitlements x
          where x.owner_id = p_owners[i] and x.package_id is null and x.source = 'retail_paid'
            and not exists (select 1 from private.entitlements y where y.renews_entitlement_id = x.id)
          order by random() limit 1;
        if base.id is not null then s := base.ends_at + make_interval(hours => (random() * 10 - 7)::integer); end if;
      elsif shape in (6, 7) then
        pkg := gen_random_uuid();
        insert into private.slot_packages(id, owner_id, term_days, slot_count) values (pkg, p_owners[i], 30, 5);
      elsif shape in (8, 9) then
        select null::uuid as id, null::uuid as chain, x.package_id, max(x.ends_at) as ends_at into base from private.entitlements x
          where x.owner_id = p_owners[i] and x.package_id is not null group by x.package_id order by random() limit 1;
        if base.package_id is not null then pkg := base.package_id; s := base.ends_at + make_interval(hours => (random() * 10 - 7)::integer); end if;
      end if;
      e := s + interval '30 days'; pay := null; ent := gen_random_uuid();
      if src = 'retail_paid' then
        pay := gen_random_uuid();
        st := case when random() < 0.8 then 'complete' else (array['failed', 'refunded', 'chargeback', 'expired'])[1 + floor(random() * 4)::integer] end;
        insert into private.payments(id, owner_id, product_kind, plan_version_id, amount_cents, currency, snapshot, status, fulfillment_status, provider_transaction_id, completed_at)
          values (pay, p_owners[i], 'plan', gen_random_uuid(), 6900, 'ZAR', '{"label":"Slot","duration_days":"30"}', st,
            case when st = 'complete' then 'fulfilled' else 'reversed' end,
            case when st in ('complete', 'refunded', 'chargeback') then 'tx-' || pay end,
            case when st in ('complete', 'refunded', 'chargeback') then s end);
      end if;
      st := case when random() < 0.9 then 'active' else (array['pending_verification', 'revoked'])[1 + floor(random() * 2)::integer] end;
      insert into private.entitlements(id, owner_id, source, payment_id, payment_line_id, granted_by, area, slot_capacity, max_photos, max_videos, starts_at, ends_at, status, revoked_reason, slot_id, renews_entitlement_id, package_id)
        values (ent, p_owners[i], src, pay, case when pay is not null then gen_random_uuid() end,
          case when pay is null then p_owners[i] end,
          case when src = 'free_credit' or random() < 0.3 then null when random() < 0.85 then 'market' else 'business' end,
          1 + floor(random() * 4)::integer, 1 + floor(random() * 4)::integer, floor(random() * 3)::integer, s, e, st,
          case when st = 'revoked' then 'synthetic' end,
          case when shape in (3, 4, 5) then base.chain end, case when shape in (3, 4, 5) then base.id end, pkg);
      if random() < 0.2 then
        insert into private.entitlement_members(entitlement_id, member_id, added_by)
          values (ent, p_owners[1 + (i % n)], p_owners[i]);
      end if;
    end loop;
  end loop;
  for g in select x.id, x.owner_id, (select m.member_id from private.entitlement_members m where m.entitlement_id = x.id) as member_id
      from private.entitlements x order by x.id loop
    for k in 1..floor(random() * 4)::integer loop
      pid := gen_random_uuid();
      -- Mostly the grant's owner or team member; sometimes someone with no right to it.
      who := case when random() < 0.05 then p_owners[1 + floor(random() * n)::integer]
        when random() < 0.4 then coalesce(g.member_id, g.owner_id) else g.owner_id end;
      s := now() + make_interval(hours => (-300 * random() + 10)::integer);
      st := case when random() < 0.9 then 'market' else 'business' end;
      insert into private.posts(id, owner_id, kind, area, category_key, title, description, province_id, city_id, status, published_at, visible_until)
        values (pid, who, case st when 'market' then 'listing' else 'business' end, st, 'other_items', 'Random slot post',
          'A synthetic description long enough for every rule.', 'gp', 'gp_johannesburg',
          case when random() < 0.93 then 'live' else 'paused' end,
          s, greatest(s + interval '1 hour', now() + make_interval(hours => (900 * random() - 200)::integer)));
      insert into private.post_activations(post_id, entitlement_id, owner_id, released_at, release_reason)
        select pid, g.id, case when random() < 0.98 then who else g.owner_id end, r.at, case when r.at is not null then 'owner' end
        from (select case when random() < 0.05 then now() end as at) r;
      img := null;
      foreach purposes in array array['cover', 'logo', 'gallery', 'gallery', 'gallery', 'video', 'video'] loop
        if random() < 0.35 then
          -- The same picture may serve twice; positions may have gaps.
          if img is null or purposes = 'video' or random() < 0.7 then
            img := gen_random_uuid();
            insert into private.media_objects(id, owner_id, kind, object_key, declared_bytes, size_bytes, sha256, mime, width, height, state)
              values (img, who, case when purposes = 'video' then 'video' else 'image' end, 'media/' || img, 2048, 2048,
                encode(sha256(convert_to(img::text, 'UTF8')), 'hex'), case when purposes = 'video' then 'video/mp4' else 'image/jpeg' end, 800, 600, 'ready');
          end if;
          insert into private.post_media(post_id, object_id, purpose, position)
            select pid, img, purposes, case when purposes in ('cover', 'logo') then 0 else
              (select coalesce(max(pm.position) + 1, 0) from private.post_media pm where pm.post_id = pid and pm.purpose = purposes) + (random() * 0.7)::integer end
            on conflict do nothing;
        end if;
        if purposes = 'video' then img := null; end if;
      end loop;
      if random() < 0.06 then
        insert into private.frontend_content_holds(id, post_id, account_id, actor_id, reason, applied_at, released_at, released_by, release_reason)
          select gen_random_uuid(), pid, who, who, 'Synthetic hold for a comparison.', now() - interval '2 hours', r.at,
            case when r.at is not null then who end, case when r.at is not null then 'cleared' end
          from (select case when random() < 0.5 then now() - interval '1 hour' end as at) r;
      end if;
    end loop;
  end loop;
  for i in 1..n loop
    pid := gen_random_uuid();
    insert into private.posts(id, owner_id, kind, area, category_key, activity_key, title, description, province_id, city_id, status, published_at, visible_until)
      select pid, p_owners[i], 'event', 'tourism_events', a.category_key, a.key, 'Random event', 'A synthetic event description for every rule.', 'gp', 'gp_johannesburg', 'live',
        now() - interval '2 days', now() + make_interval(hours => (100 * random() - 30)::integer)
      from private.category_activities a where a.category_key = 'events' order by a.key limit 1;
    insert into private.event_details(post_id, starts_at, ends_at, timezone)
      values (pid, date_trunc('milliseconds', now() - interval '31 hours'),
        date_trunc('milliseconds', now() + make_interval(hours => (100 * random() - 30)::integer)), 'Africa/Johannesburg');
  end loop;
  set local session_replication_role = origin;
end$$;`;
