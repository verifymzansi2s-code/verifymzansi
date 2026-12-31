-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_held(p_permission uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  -- What stops an approval without ending it: a refused ID check that staff did
  -- not clear, or a ban or block on a detail that was checked for it.
  select exists(select 1 from private.posting_route_permissions r where r.id=p_permission and (
    exists(select 1 from private.posting_route_id_holds h where h.owner_id=r.owner_id and h.cleared_at is null)
    or internal.phone_number_banned(r.phone)
    or internal.posting_route_blocked('registration_number',r.registration_number)
    or internal.posting_route_blocked('email_domain',split_part(r.sign_in_email,'@',2))
    or exists(select 1 from private.posting_route_identities i where i.permission_id=r.id
      and (internal.posting_route_blocked('identity',i.identity_hmac) or exists(select 1 from private.banned_identities b
        where b.identity_hmac=i.identity_hmac and b.retain_until>clock_timestamp())))));
$function$;
alter function internal.posting_route_held(uuid) owner to postgres;
revoke all on function internal.posting_route_held(uuid) from public;
