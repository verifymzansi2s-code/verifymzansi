-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.slot_place_allowed(p_owner uuid, p_entitlement uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  -- Which places an account may put posts in. An account that posts on a posting
  -- route approval uses the Individual slots it bought itself; not a package
  -- (its own of before, or another member's), a free credit or a free week.
  select internal.slot_approval_ends(p_owner) is null or exists(select 1 from private.entitlements e
    where e.id=p_entitlement and e.owner_id=p_owner and e.source='retail_paid' and e.package_id is null and e.slot_capacity=1);
$function$;
alter function internal.slot_place_allowed(uuid,uuid) owner to postgres;
revoke all on function internal.slot_place_allowed(uuid,uuid) from public;
