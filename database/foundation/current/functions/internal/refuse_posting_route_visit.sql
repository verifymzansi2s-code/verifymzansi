-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.refuse_posting_route_visit(p_case uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:review'); x private.posting_route_cases;
begin
  if p_reason is null or p_reason not in('nobody_there','not_the_shop','not_the_person','no_control_shown','no_document','unsafe') then
    raise exception 'a reason is required' using errcode='22023'; end if;
  x:=internal.lock_posting_route_case(p_case,null);
  actor:=internal.staff_actor('posting_route:review');
  if x.visitor_id is distinct from actor then raise exception 'shop visit not found' using errcode='PT404'; end if;
  if x.state<>'booked' or clock_timestamp()<x.visit_at then
    raise exception 'the visit is not now' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,'visitor_refused',actor);
  perform internal.end_posting_route_case(x.id,'refused','visitor_'||p_reason,actor);
  return jsonb_build_object('case_id',x.id,'state','refused');
end;
$function$;
alter function internal.refuse_posting_route_visit(uuid,text) owner to postgres;
revoke all on function internal.refuse_posting_route_visit(uuid,text) from public;
