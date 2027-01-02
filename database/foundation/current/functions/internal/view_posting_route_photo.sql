-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.view_posting_route_photo(p_case uuid, p_artifact uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('evidence:view'); x private.posting_route_cases; ph private.posting_route_case_photos;
begin
  x:=internal.lock_posting_route_case(p_case,null);
  actor:=internal.staff_actor('evidence:view');
  if x.visitor_id is distinct from actor then perform internal.join_posting_route_case(x.id,x.owner_id,actor,'oversight'); end if;
  select p.* into ph from private.posting_route_case_photos p join private.evidence_artifacts a on a.id=p.artifact_id
    where p.case_id=x.id and p.artifact_id=p_artifact and a.state='clean' and a.content_sha256=p.content_digest
      and (a.retain_until is null or a.retain_until>clock_timestamp());
  if ph.artifact_id is null then raise exception 'photo not available' using errcode='PT404'; end if;
  insert into private.posting_route_case_events(case_id,event,actor_id,artifact_id) values(x.id,'photo_viewed',actor,ph.artifact_id);
  return jsonb_build_object('case_id',x.id,'artifact_id',ph.artifact_id,'owner_shown',ph.owner_shown,'word',x.visit_word);
end;
$function$;
alter function internal.view_posting_route_photo(uuid,uuid) owner to postgres;
revoke all on function internal.view_posting_route_photo(uuid,uuid) from public;
