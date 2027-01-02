-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.end_posting_route_visit(p_case uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:configure'); x private.posting_route_cases;
begin
  if p_reason is null or p_reason not in('no_visitor','not_confirmed','invited_by_mistake','risk') then
    raise exception 'a reason is required' using errcode='22023'; end if;
  x:=internal.lock_posting_route_case(p_case,null);
  actor:=internal.staff_actor('posting_route:configure');
  if actor=x.owner_id then raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  perform internal.end_posting_route_case(x.id,'refused','staff_'||p_reason,actor);
  return jsonb_build_object('case_id',x.id,'state','refused');
end;
$function$;
alter function internal.end_posting_route_visit(uuid,text) owner to postgres;
revoke all on function internal.end_posting_route_visit(uuid,text) from public;
