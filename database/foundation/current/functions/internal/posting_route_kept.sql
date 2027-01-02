-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_kept(p_owner uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  -- Nothing of an account is deleted under a legal hold, a fraud hold or an
  -- open report.
  select exists(select 1 from private.legal_holds h where h.subject_id=p_owner and h.released_at is null)
    or exists(select 1 from private.evidence_cases c join private.evidence_fraud_holds f on f.case_id=c.id
      where c.subject_id=p_owner and f.closed_at is null)
    or exists(select 1 from private.reports r where r.status='open' and p_owner in(r.subject_account_id,r.duplicate_owner_b))
    or exists(select 1 from private.reports r join private.posts p on p.id=r.post_id where r.status='open' and p.owner_id=p_owner);
$function$;
alter function internal.posting_route_kept(uuid) owner to postgres;
revoke all on function internal.posting_route_kept(uuid) from public;
