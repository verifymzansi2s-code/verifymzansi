-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_identity_clash(p_owner uuid, p_identity_hmac text)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  -- Why a fingerprint cannot be accepted for an account because of the posting
  -- routes: blocked, confirmed for another account's open approval, or another
  -- person than the one confirmed for this account's own open approval.
  select case
    when internal.posting_route_blocked('identity',p_identity_hmac) then 'blocked'
    when exists(select 1 from private.posting_route_identities i join private.posting_route_permissions r on r.id=i.permission_id
      where i.identity_hmac=p_identity_hmac and i.owner_id<>p_owner and r.ended_at is null) then 'duplicate'
    when exists(select 1 from private.posting_route_identities i join private.posting_route_permissions r on r.id=i.permission_id
      where i.owner_id=p_owner and i.identity_hmac<>p_identity_hmac and r.ended_at is null) then 'other_person' end;
$function$;
alter function internal.posting_route_identity_clash(uuid,text) owner to postgres;
revoke all on function internal.posting_route_identity_clash(uuid,text) from public;
