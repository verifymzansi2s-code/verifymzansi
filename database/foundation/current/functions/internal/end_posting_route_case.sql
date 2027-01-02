-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.end_posting_route_case(p_case uuid, p_state text, p_code text, p_actor uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare x private.posting_route_cases; now_at timestamptz; keep interval;
begin
  if p_state is null or p_state not in('approved','refused','expired','cancelled') then
    raise exception 'unknown end of a case' using errcode='22023'; end if;
  select * into x from private.posting_route_cases c where c.id=p_case for update;
  if not found or x.ended_at is not null then return false; end if;
  now_at:=clock_timestamp(); keep:=case when p_state='approved' then interval '90 days' else interval '30 days' end;
  delete from private.posting_route_case_entries e where e.case_id=x.id;
  delete from private.posting_route_case_codes c where c.case_id=x.id;
  update private.posting_route_cases c set state=p_state,end_code=p_code,ended_at=now_at,version=c.version+1 where c.id=x.id;
  insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,p_state,p_actor);
  -- Closed, not decided: a decision would cut the photos of an approval short.
  update private.evidence_cases e set status='closed',claimed_by=null,claim_expires_at=null,claim_nonce=null,
    version=least(e.version::bigint+1,2147483647)::integer where e.id=x.id and e.status='open';
  update private.evidence_artifacts a set retain_until=least(coalesce(a.retain_until,'infinity'::timestamptz),now_at+keep)
    where a.case_id=x.id and a.state in('uploaded','clean','rejected');
  return true;
end;
$function$;
alter function internal.end_posting_route_case(uuid,text,text,uuid) owner to postgres;
revoke all on function internal.end_posting_route_case(uuid,text,text,uuid) from public;
