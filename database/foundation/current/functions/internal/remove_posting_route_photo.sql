-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.remove_posting_route_photo(p_case uuid, p_artifact uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare x private.posting_route_cases;
begin
  x:=internal.posting_route_visit_in_hand(p_case);
  delete from private.posting_route_case_photos p where p.case_id=x.id and p.artifact_id=p_artifact;
  if not found then raise exception 'photo not available' using errcode='PT404'; end if;
  update private.evidence_artifacts a set retain_until=clock_timestamp() where a.id=p_artifact and a.state in('uploaded','clean','rejected');
  insert into private.posting_route_case_events(case_id,event,actor_id,artifact_id) values(x.id,'photo_removed',x.visitor_id,p_artifact);
  return jsonb_build_object('artifact_id',p_artifact,'removed',true);
end;
$function$;
alter function internal.remove_posting_route_photo(uuid,uuid) owner to postgres;
revoke all on function internal.remove_posting_route_photo(uuid,uuid) from public;
