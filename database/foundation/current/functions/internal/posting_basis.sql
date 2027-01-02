-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_basis(p_owner uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  return (select r.id from private.posting_route_permissions r where r.owner_id=p_owner and r.route_key=internal.posting_permission_key(p_owner,null));
end;
$function$;
alter function internal.posting_basis(uuid) owner to postgres;
revoke all on function internal.posting_basis(uuid) from public;
