-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.end_posting_route_approval(p_permission uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:configure'); note text:=internal.posting_route_text(internal.posting_route_reason(p_reason),5,500);
  subject uuid; open_visit uuid; now_at timestamptz;
begin
  select x.owner_id into subject from private.posting_route_permissions x where x.id=p_permission;
  if subject is null then raise exception 'approval unavailable' using errcode='PT409',detail='posting_route_stop_changed'; end if;
  perform internal.lock_evidence_subject(subject);
  actor:=internal.staff_actor('posting_route:configure');
  perform internal.assert_posting_route_staff(actor,subject,'posting_route:configure');
  select c.id into open_visit from private.posting_route_cases c where c.owner_id=subject and c.ended_at is null;
  -- Nor does whoever visits now end that visit from here.
  if open_visit is not null then
    perform internal.join_posting_route_case(open_visit,subject,actor,'oversight');
    perform internal.end_posting_route_case(open_visit,'refused','approval_ended',actor); end if;
  now_at:=clock_timestamp();
  update private.posting_route_permissions r set ended_at=greatest(now_at,r.granted_at),end_reason=note where r.id=p_permission and r.ended_at is null;
  if not found then raise exception 'this approval is not running' using errcode='PT409',detail='posting_route_stop_changed'; end if;
  insert into private.posting_route_permission_events(permission_id,event,actor_id,reason) values(p_permission,'ended',actor,note);
  perform internal.pause_posting_route_posts(subject);
  return jsonb_build_object('permission_id',p_permission,'status','ended');
end;
$function$;
alter function internal.end_posting_route_approval(uuid,text) owner to postgres;
revoke all on function internal.end_posting_route_approval(uuid,text) from public;
