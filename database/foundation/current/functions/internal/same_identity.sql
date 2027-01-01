-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.same_identity(p_one uuid, p_other uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select coalesce(p_one = p_other, false)
    or exists(select 1 from private.accepted_identity_facts a
      join private.accepted_identity_facts b on b.identity_hmac=a.identity_hmac
      where a.owner_id=p_one and b.owner_id=p_other)
    -- The person confirmed for a posting route approval counts too.
    or exists(select 1 from private.posting_route_identities a
      where a.owner_id in (p_one,p_other) and a.corrected_at is null and exists(
        select 1 from private.accepted_identity_facts b where b.identity_hmac=a.identity_hmac
          and b.owner_id in (p_one,p_other) and b.owner_id<>a.owner_id
        union all
        select 1 from private.posting_route_identities b where b.identity_hmac=a.identity_hmac and b.corrected_at is null
          and b.owner_id in (p_one,p_other) and b.owner_id<>a.owner_id));
$function$;
alter function internal.same_identity(uuid,uuid) owner to postgres;
revoke all on function internal.same_identity(uuid,uuid) from public;
