-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.use_posting_route_code(p_case uuid, p_version integer, p_digest text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:review'); x private.posting_route_cases; now_at timestamptz; word text; used uuid;
begin
  if p_version is null then raise exception 'the version is required' using errcode='22023'; end if;
  x:=internal.lock_posting_route_case(p_case,p_version);
  actor:=internal.staff_actor('posting_route:review'); now_at:=clock_timestamp();
  if x.visitor_id is distinct from actor then raise exception 'shop visit not found' using errcode='PT404'; end if;
  perform internal.assert_posting_route_visit_open(x.renewal_of is not null);
  perform internal.join_posting_route_case(x.id,x.owner_id,actor,'gathering');
  now_at:=clock_timestamp();
  if x.state<>'booked' or x.identity_hmac is not null or now_at<x.visit_at or now_at>=x.visit_at+interval '1 hour' then
    raise exception 'the visit is not now' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  if (select count(*) from private.posting_route_case_events e where e.case_id=x.id and e.event='code_refused' and e.created_at>=x.visit_at)>=5 then
    return jsonb_build_object('status','stopped'); end if;
  update private.posting_route_case_codes c set used_at=now_at,visitor_session=(auth.jwt()->>'session_id')::uuid
    where c.case_id=x.id and c.case_version=x.version and c.visitor_id=actor and c.used_at is null and c.expires_at>now_at and c.digest=p_digest
    returning c.id into used;
  if used is null then
    insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,'code_refused',actor);
    return jsonb_build_object('status','refused'); end if;
  word:=coalesce(x.visit_word,(array['BAOBAB','PROTEA','KUDU','IMPALA','AMBER','RIVER','THUNDER','MARULA','ROOIBOS','DASSIE','SPRING','COPPER'])
    [1+(get_byte(uuid_send(gen_random_uuid()),0)%12)]||' '||(1000+(('x'||substr(md5(gen_random_uuid()::text),1,7))::bit(28)::integer%9000))::text);
  update private.posting_route_cases c set visit_word=word where c.id=x.id;
  insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,'code_used',actor);
  return jsonb_build_object('status','used','code_id',used,'word',word);
end;
$function$;
alter function internal.use_posting_route_code(uuid,integer,text) owner to postgres;
revoke all on function internal.use_posting_route_code(uuid,integer,text) from public;
