-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.reserve_posting_route_photo(p_case uuid, p_digest text, p_mime text, p_owner_shown boolean, p_lat numeric, p_lng numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare x private.posting_route_cases; art private.evidence_artifacts; seen private.posting_route_case_photos;
begin
  if p_digest is null or p_digest !~ '^[0-9a-f]{64}$' or p_owner_shown is null or p_mime is null or p_mime not in('image/jpeg','image/png','image/webp')
    or (p_lat is null)<>(p_lng is null) or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'valid visit photograph required' using errcode='22023'; end if;
  x:=internal.posting_route_visit_in_hand(p_case);
  perform internal.assert_posting_route_visit_open(x.renewal_of is not null);
  select * into seen from private.posting_route_case_photos p where p.case_id=x.id and p.content_digest=p_digest;
  if found then
    select * into art from private.evidence_artifacts a where a.id=seen.artifact_id;
    if seen.visitor_id<>x.visitor_id or seen.mime<>p_mime or seen.owner_shown<>p_owner_shown or art.state not in('intent','uploaded','clean') then
      raise exception 'photo upload no longer available' using errcode='PT409'; end if;
    return jsonb_build_object('artifact_id',art.id,'owner_id',x.owner_id,'completed',art.state='clean');
  end if;
  if (select count(*) from private.evidence_artifacts a where a.case_id=x.id and a.created_at>=x.visit_at)>=20
    or (select count(*) from private.posting_route_case_photos p where p.case_id=x.id)>=12 then
    raise exception 'visit photo limit reached' using errcode='PT429'; end if;
  insert into private.evidence_artifacts(case_id,owner_id,purpose,object_key)
    values(x.id,x.owner_id,'route_visit_photo','evidence/'||x.id||'/'||gen_random_uuid()) returning * into art;
  insert into private.posting_route_case_photos(artifact_id,case_id,case_version,visitor_id,content_digest,mime,owner_shown,latitude,longitude)
    values(art.id,x.id,x.version,x.visitor_id,p_digest,p_mime,p_owner_shown,p_lat,p_lng);
  insert into private.posting_route_case_events(case_id,event,actor_id,artifact_id) values(x.id,'photo_added',x.visitor_id,art.id);
  return jsonb_build_object('artifact_id',art.id,'owner_id',x.owner_id,'completed',false);
end;
$function$;
alter function internal.reserve_posting_route_photo(uuid,text,text,boolean,numeric,numeric) owner to postgres;
revoke all on function internal.reserve_posting_route_photo(uuid,text,text,boolean,numeric,numeric) from public;
