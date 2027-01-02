-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.open_posting_route_phone_change(p_permission uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:configure'); note text:=internal.posting_route_text(internal.posting_route_reason(p_reason),5,500); subject uuid;
begin
  select x.owner_id into subject from private.posting_route_permissions x where x.id=p_permission;
  if subject is null then raise exception 'approval unavailable' using errcode='PT409',detail='posting_route_stop_changed'; end if;
  perform internal.lock_evidence_subject(subject);
  actor:=internal.staff_actor('posting_route:configure');
  perform internal.assert_posting_route_visit_open(true);
  perform internal.assert_posting_route_staff(actor,subject,'posting_route:configure');
  if not exists(select 1 from private.posting_route_permissions r where r.id=p_permission and r.route='shop_visit' and r.ended_at is null
      and r.stopped_at is null and r.expires_at>clock_timestamp() for update) or internal.posting_route_held(p_permission) then
    raise exception 'this approval is not running' using errcode='PT409',detail='posting_route_stop_changed'; end if;
  if internal.posting_route_details_held(subject) then
    raise exception 'a shop visit is already open' using errcode='PT409',detail='posting_route_visit_open'; end if;
  -- One change until the next visit, and one opening at a time.
  if internal.posting_route_phone_change_open(subject) is not null or exists(select 1 from private.posting_route_permission_events e
      where e.permission_id=p_permission and e.event='phone_changed') then
    raise exception 'a change was opened already' using errcode='PT409',detail='posting_route_phone_opened'; end if;
  insert into private.posting_route_permission_events(permission_id,event,actor_id,reason) values(p_permission,'phone_opened',actor,note);
  return jsonb_build_object('permission_id',p_permission,'until',clock_timestamp()+interval '24 hours');
end;
$function$;
alter function internal.open_posting_route_phone_change(uuid,text) owner to postgres;
revoke all on function internal.open_posting_route_phone_change(uuid,text) from public;
