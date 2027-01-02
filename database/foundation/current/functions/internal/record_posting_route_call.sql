-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.record_posting_route_call(p_case uuid, p_version integer, p_kind text, p_confirmed boolean, p_source text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:configure'); x private.posting_route_cases; source_text text; now_at timestamptz;
begin
  if p_kind is null or p_kind not in('number','video') or p_confirmed is null or (p_kind='video' and p_source is not null) then
    raise exception 'a call and its result are required' using errcode='22023'; end if;
  if p_kind='number' then source_text:=internal.posting_route_text(p_source,3,300); end if;
  if p_version is null then raise exception 'the version is required' using errcode='22023'; end if;
  x:=internal.lock_posting_route_case(p_case,p_version);
  actor:=internal.staff_actor('posting_route:configure'); now_at:=clock_timestamp();
  perform internal.assert_posting_route_visit_open(x.renewal_of is not null);
  perform internal.join_posting_route_case(x.id,x.owner_id,actor,'oversight');
  if x.state not in('visited','calling') then
    raise exception 'this shop visit changed' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  if p_kind='video' and ((now_at at time zone 'Africa/Johannesburg')::date<=(x.visit_at at time zone 'Africa/Johannesburg')::date
    or not exists(select 1 from private.posting_route_case_events e join private.posting_route_case_photos p on p.artifact_id=e.artifact_id
      where e.case_id=x.id and p.case_id=x.id and p.owner_shown and e.event='photo_viewed' and e.actor_id=actor and e.created_at>=x.reported_at)) then
    raise exception 'the video call comes on a later day, after looking at the photo with the owner' using errcode='PT409',detail='posting_route_call_early'; end if;
  if p_kind='video' and (select c.confirmed from private.posting_route_case_calls c where c.case_id=x.id and c.kind='number'
      order by c.called_at desc,c.id desc limit 1) is distinct from true then
    raise exception 'the call to a number you found comes first' using errcode='PT409',detail='posting_route_calls'; end if;
  if (select count(*) from private.posting_route_case_calls c where c.case_id=x.id)>=10 then
    raise exception 'too many calls' using errcode='PT429'; end if;
  insert into private.posting_route_case_calls(case_id,kind,caller_id,confirmed,source) values(x.id,p_kind,actor,p_confirmed,source_text);
  update private.posting_route_cases c set state='calling',version=c.version+1 where c.id=x.id;
  insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,'call_recorded',actor);
  return jsonb_build_object('case_id',x.id,'state','calling','version',x.version+1);
end;
$function$;
alter function internal.record_posting_route_call(uuid,integer,text,boolean,text) owner to postgres;
revoke all on function internal.record_posting_route_call(uuid,integer,text,boolean,text) from public;
