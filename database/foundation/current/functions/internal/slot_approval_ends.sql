-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.slot_approval_ends(p_owner uuid)
 RETURNS timestamp with time zone
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  -- Until when days may be sold to an account. No answer means no end: an
  -- accepted ID review, or an account that never had a posting route approval
  -- (the ID check decides about those). An approval that does not run now, or
  -- whose route is closed, answers -infinity: nothing may be sold.
  select case when internal.current_verified_identity(p_owner) is null
      and exists(select 1 from private.posting_route_permissions r where r.owner_id=p_owner)
    then coalesce((select r.expires_at from private.posting_route_permissions r
      where r.owner_id=p_owner and r.route_key=internal.posting_permission_key(p_owner, null)), '-infinity') end;
$function$;
alter function internal.slot_approval_ends(uuid) owner to postgres;
revoke all on function internal.slot_approval_ends(uuid) from public;
