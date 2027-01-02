-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_own_identity(p_staff uuid, p_fingerprint text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  return exists(select 1 from private.accepted_identity_facts f where f.owner_id=p_staff and f.identity_hmac=p_fingerprint)
    or exists(select 1 from private.posting_route_identities i where i.owner_id=p_staff and i.identity_hmac=p_fingerprint and i.corrected_at is null);
end;
$function$;
alter function internal.posting_route_own_identity(uuid,text) owner to postgres;
revoke all on function internal.posting_route_own_identity(uuid,text) from public;
