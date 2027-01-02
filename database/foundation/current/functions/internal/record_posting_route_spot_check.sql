-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.record_posting_route_spot_check(p_permission uuid, p_as_reported boolean, p_note text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:review'); note text:=internal.posting_route_text(internal.posting_route_reason(p_note),5,500);
  r private.posting_route_permissions; subject uuid;
begin
  if p_as_reported is null then raise exception 'a result is required' using errcode='22023'; end if;
  select x.owner_id into subject from private.posting_route_permissions x where x.id=p_permission;
  if subject is null then raise exception 'approval unavailable' using errcode='PT409',detail='posting_route_stop_changed'; end if;
  perform internal.lock_verification_subject(subject);
  select x.* into r from private.posting_route_permissions x where x.id=p_permission for update;
  actor:=internal.staff_actor('posting_route:review');
  perform internal.assert_posting_route_staff(actor,subject,'posting_route:review');
  if exists(select 1 from private.posting_route_case_people p join private.posting_route_cases c on c.id=p.case_id
      where c.permission_id=r.id and (p.side<>'gathering' or p.staff_id=c.visitor_id or exists(select 1 from private.posting_route_case_events e
        where e.case_id=c.id and e.event='code_used' and e.actor_id=p.staff_id))
        and internal.posting_route_related(p.staff_id,actor))
    or internal.posting_route_related(r.gathered_by,actor) or internal.posting_route_related(r.approved_by,actor) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  -- Also after the approval ended, or the next one could never be given.
  if not exists(select 1 from private.posting_route_permission_events e where e.permission_id=r.id and e.event='spot_chosen')
    or exists(select 1 from private.posting_route_permission_events e where e.permission_id=r.id and e.event in('spot_passed','spot_failed')) then
    raise exception 'this approval is not running' using errcode='PT409',detail='posting_route_stop_changed'; end if;
  insert into private.posting_route_permission_events(permission_id,event,actor_id,reason)
    values(r.id,case when p_as_reported then 'spot_passed' else 'spot_failed' end,actor,note);
  if not p_as_reported and r.stopped_at is null and r.ended_at is null then perform internal.stop_posting_route(r.id,note); end if;
  return jsonb_build_object('permission_id',r.id,'as_reported',p_as_reported);
end;
$function$;
alter function internal.record_posting_route_spot_check(uuid,boolean,text) owner to postgres;
revoke all on function internal.record_posting_route_spot_check(uuid,boolean,text) from public;
