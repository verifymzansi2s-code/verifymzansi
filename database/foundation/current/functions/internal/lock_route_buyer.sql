-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.lock_route_buyer(p_owner uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  -- The person's lock, before any payment or slot is locked, for an account that
  -- has or had a posting route approval: a stop, a payment and added days then
  -- follow one another. Other accounts wait for nothing new.
  if exists(select 1 from private.posting_route_permissions r where r.owner_id=p_owner) then
    perform internal.lock_evidence_subject(p_owner);
  end if;
end;
$function$;
alter function internal.lock_route_buyer(uuid) owner to postgres;
revoke all on function internal.lock_route_buyer(uuid) from public;
