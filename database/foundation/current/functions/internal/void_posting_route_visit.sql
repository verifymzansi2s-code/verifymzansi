-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.void_posting_route_visit(p_case uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  delete from private.posting_route_case_entries e where e.case_id=p_case;
  delete from private.posting_route_case_codes c where c.case_id=p_case;
  delete from private.posting_route_case_photos p where p.case_id=p_case;
  update private.evidence_artifacts a set retain_until=clock_timestamp() where a.case_id=p_case and a.state in('uploaded','clean','rejected');
  update private.posting_route_cases c set identity_hmac=null,confirmed_name=null,visit_word=null,report=null,reported_at=null where c.id=p_case;
end;
$function$;
alter function internal.void_posting_route_visit(uuid) owner to postgres;
revoke all on function internal.void_posting_route_visit(uuid) from public;
