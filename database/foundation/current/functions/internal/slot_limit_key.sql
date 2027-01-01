-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.slot_limit_key(p_owner uuid)
 RETURNS text
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  -- What an account's Individual slots are counted under: its accepted ID
  -- review; else its posting route approval since its last ID review, the open
  -- one before the last ended one; else the last ID review it had (internal.individual_slot_identity).
  select coalesce(internal.current_verified_identity(p_owner),
    (select r.route_key from private.posting_route_permissions r where r.owner_id=p_owner
        and not exists(select 1 from private.accepted_identity_facts f where f.owner_id=p_owner
          and (f.revoked_at is null or f.revoked_at>=r.granted_at))
      order by (r.ended_at is null) desc, r.granted_at desc, r.id desc limit 1),
    internal.individual_slot_identity(p_owner));
$function$;
alter function internal.slot_limit_key(uuid) owner to postgres;
revoke all on function internal.slot_limit_key(uuid) from public;
