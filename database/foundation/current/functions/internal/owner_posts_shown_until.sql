-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.owner_posts_shown_until(p_owner uuid, p_post_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS TABLE(post_id uuid, shown_until timestamp with time zone)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
begin
  return query
  with recursive target_posts as (
    select p.id, p.kind, p.visible_until
    from private.posts p
    where p.owner_id = p_owner
      and ((p_post_ids is null and p.edit_of is null)
           or (p_post_ids is not null and p.id = any(p_post_ids)))
  ),
  active_slots as (
    select tp.id as post_id, a.entitlement_id, e.ends_at, coalesce(e.slot_id, e.id) as chain,
      e.package_id, e.source
    from target_posts tp
    join private.post_activations a on a.post_id = tp.id and a.released_at is null
    join private.entitlements e on e.id = a.entitlement_id and e.status = 'active'
    where tp.kind <> 'event' and tp.visible_until is not null
  ),
  chain_run(entitlement_id, ends_at, chain) as (
    select distinct s.entitlement_id, s.ends_at, s.chain
    from active_slots s
    union all
    select r.entitlement_id, n.ends_at, r.chain
    from chain_run r
    join private.entitlements n
      on n.slot_id = r.chain
     and n.status = 'active'
     and n.starts_at <= r.ends_at
     and n.ends_at > r.ends_at
  ),
  chain_paid as (
    select r.entitlement_id, max(r.ends_at) as chain_end
    from chain_run r
    group by r.entitlement_id
  ),
  pkg_ids as (
    select distinct s.package_id
    from active_slots s
    where s.package_id is not null
  ),
  pkg_post_counts as (
    select pk.package_id, count(a.id)::integer as post_count
    from pkg_ids pk
    left join private.entitlements c on c.package_id = pk.package_id
    left join private.post_activations a on a.entitlement_id = c.id and a.released_at is null
    group by pk.package_id
  ),
  pkg_renewal as (
    select s.entitlement_id, max(n.ends_at) as renewal_end
    from (select distinct s0.entitlement_id, s0.package_id, s0.ends_at
          from active_slots s0 where s0.package_id is not null) s
    join private.entitlements n
      on n.package_id = s.package_id
     and n.status = 'active'
     and n.starts_at <= s.ends_at
     and n.ends_at > s.ends_at
    join pkg_post_counts pc on pc.package_id = s.package_id
    group by s.entitlement_id, pc.post_count
    having sum(n.slot_capacity) >= pc.post_count
  ),
  paid_ends as (
    select s.post_id, s.entitlement_id, s.package_id, s.source,
      greatest(cp.chain_end, pr.renewal_end) as paid_end
    from active_slots s
    join chain_paid cp on cp.entitlement_id = s.entitlement_id
    left join pkg_renewal pr on pr.entitlement_id = s.entitlement_id
  )
  select tp.id as post_id,
    case
      when tp.kind = 'event' or tp.visible_until is null then tp.visible_until
      when pe.entitlement_id is null then tp.visible_until
      when pe.paid_end > statement_timestamp() then pe.paid_end
      when pe.package_id is null and pe.source = 'retail_paid' then
        coalesce(internal.slot_package_takeover_end(pe.entitlement_id), pe.paid_end)
      else pe.paid_end
    end as shown_until
  from target_posts tp
  left join paid_ends pe on pe.post_id = tp.id;
end;
$function$;
alter function internal.owner_posts_shown_until(uuid,uuid[]) owner to postgres;
revoke all on function internal.owner_posts_shown_until(uuid,uuid[]) from public;
