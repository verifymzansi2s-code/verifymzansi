-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_details_held(p_owner uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  return exists(select 1 from private.posting_route_cases c where c.owner_id=p_owner and c.ended_at is null and c.details_frozen_at is not null);
end;
$function$;
alter function internal.posting_route_details_held(uuid) owner to postgres;
revoke all on function internal.posting_route_details_held(uuid) from public;
