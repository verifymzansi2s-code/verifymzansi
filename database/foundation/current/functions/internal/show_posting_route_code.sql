-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.show_posting_route_code(p_case uuid, p_version integer, p_visitor uuid, p_digest text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); x private.posting_route_cases; now_at timestamptz; code private.posting_route_case_codes;
begin
  if p_digest is null or p_digest !~ '^[0-9a-f]{64}$' then raise exception 'a code is required' using errcode='22023'; end if;
  if p_version is null then raise exception 'the version is required' using errcode='22023'; end if;
  x:=internal.lock_posting_route_case(p_case,p_version);
  actor:=internal.price_draft_actor(); now_at:=clock_timestamp();
  if x.owner_id<>actor then raise exception 'shop visit not found' using errcode='PT404'; end if;
  perform internal.assert_posting_route_visit_open(x.renewal_of is not null);
  now_at:=clock_timestamp();
  if x.state<>'booked' or x.visitor_id is null or x.visitor_id is distinct from p_visitor or x.identity_hmac is not null
    or now_at<x.visit_at or now_at>=x.visit_at+interval '1 hour' then
    raise exception 'the visit is not now' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  if (select count(*) from private.posting_route_case_events e where e.case_id=x.id and e.event='code_shown' and e.created_at>=x.visit_at)>=10 then
    raise exception 'too many codes' using errcode='PT429'; end if;
  delete from private.posting_route_case_entries e where e.case_id=x.id;
  delete from private.posting_route_case_codes c where c.case_id=x.id;
  insert into private.posting_route_case_codes(case_id,case_version,visitor_id,owner_session,digest,created_at,expires_at)
    values(x.id,x.version,x.visitor_id,(auth.jwt()->>'session_id')::uuid,p_digest,now_at,least(now_at+interval '15 minutes',x.visit_at+interval '1 hour')) returning * into code;
  insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,'visitor_confirmed',actor),(x.id,'code_shown',actor);
  return jsonb_build_object('case_id',x.id,'code_id',code.id,'expires_at',code.expires_at);
end;
$function$;
alter function internal.show_posting_route_code(uuid,integer,uuid,text) owner to postgres;
revoke all on function internal.show_posting_route_code(uuid,integer,uuid,text) from public;
