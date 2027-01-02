-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.report_posting_route_visit(p_case uuid, p_version integer, p_report jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare x private.posting_route_cases; person text; notes text; now_at timestamptz;
begin
  if p_report is null or jsonb_typeof(p_report)<>'object' or octet_length(p_report::text)>8000
    or exists(select 1 from jsonb_object_keys(p_report) k where k not in('name','same_person','word_visible','no_id_in_photos','control','premises','notes'))
    or coalesce(p_report->>'control','') not in('registration','lease','licence','supplier_papers','staff_or_neighbours')
    or coalesce(p_report->>'premises','') not in('standalone_shop','mall_store')
    or p_report->'same_person' is distinct from 'true'::jsonb or p_report->'word_visible' is distinct from 'true'::jsonb
    or p_report->'no_id_in_photos' is distinct from 'true'::jsonb then
    raise exception 'a complete visit report is required' using errcode='22023'; end if;
  person:=internal.posting_route_text(p_report->>'name',2,200);
  if nullif(btrim(p_report->>'notes'),'') is not null then notes:=internal.posting_route_text(p_report->>'notes',1,1000); end if;
  x:=internal.posting_route_visit_in_hand(p_case); now_at:=clock_timestamp();
  perform internal.assert_posting_route_visit_open(x.renewal_of is not null);
  if x.version is distinct from p_version then
    raise exception 'this shop visit changed' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  if p_report->>'premises' is distinct from x.details->>'premises' then
    raise exception 'the shop is not as written down' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  if (select count(*) from private.posting_route_case_photos p join private.evidence_artifacts a on a.id=p.artifact_id
      where p.case_id=x.id and p.case_version=x.version and a.state='clean' and a.content_sha256=p.content_digest)<3
    or not exists(select 1 from private.posting_route_case_photos p join private.evidence_artifacts a on a.id=p.artifact_id
      where p.case_id=x.id and p.case_version=x.version and p.owner_shown and a.state='clean' and a.content_sha256=p.content_digest) then
    raise exception 'three photographs, one with the owner, are required' using errcode='PT409',detail='posting_route_photos'; end if;
  update private.posting_route_cases c set state='visited',version=c.version+1,confirmed_name=person,reported_at=now_at,
    report=jsonb_build_object('control',p_report->>'control','premises',p_report->>'premises','notes',notes,
      'photo_without_place',exists(select 1 from private.posting_route_case_photos p where p.case_id=x.id and p.latitude is null)) where c.id=x.id;
  delete from private.posting_route_case_codes c where c.case_id=x.id;
  insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,'reported',x.visitor_id);
  return jsonb_build_object('case_id',x.id,'state','visited','version',x.version+1);
end;
$function$;
alter function internal.report_posting_route_visit(uuid,integer,jsonb) owner to postgres;
revoke all on function internal.report_posting_route_visit(uuid,integer,jsonb) from public;
