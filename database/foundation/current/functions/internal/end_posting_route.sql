-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.end_posting_route(p_owner uuid, p_reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare ended uuid;
begin
  -- The system ends an open approval; the caller holds the account's lock.
  update private.posting_route_permissions r set ended_at=greatest(clock_timestamp(),r.granted_at),end_reason=p_reason
    where r.owner_id=p_owner and r.ended_at is null returning r.id into ended;
  if ended is null then return false; end if;
  insert into private.posting_route_permission_events(permission_id,event,reason) values(ended,'ended',p_reason);
  return true;
end;
$function$;
alter function internal.end_posting_route(uuid,text) owner to postgres;
revoke all on function internal.end_posting_route(uuid,text) from public;
