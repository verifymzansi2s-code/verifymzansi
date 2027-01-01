-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.record_posting_route_id_holds(p_owner uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  -- A refused or returned ID check without an accepted one since holds an
  -- approval until staff clear it. Kept here, without its reason, because the
  -- check itself is deleted after 7 days.
  insert into private.posting_route_id_holds(owner_id,source,source_id)
  select s.owner_id,s.source,s.id from (
    select k.owner_id,'refused' as source,k.id from private.identity_checks k where k.owner_id=p_owner and k.status='declined'
    union all
    select c.subject_id,'returned',v.id from private.verification_return_requests v
      join private.evidence_cases c on c.id=v.case_id and c.kind='kyc' where c.subject_id=p_owner) s
  where not exists(select 1 from private.accepted_identity_facts f where f.owner_id=p_owner and f.revoked_at is null)
  on conflict(source,source_id) do nothing;
$function$;
alter function internal.record_posting_route_id_holds(uuid) owner to postgres;
revoke all on function internal.record_posting_route_id_holds(uuid) from public;
