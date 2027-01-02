-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.propose_posting_route_restore(p_stop uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:decide'); note text; subject uuid; s private.posting_route_stops; now_at timestamptz;
begin
  note:=internal.posting_route_reason(p_reason);
  select r.owner_id into subject from private.posting_route_stops x join private.posting_route_permissions r on r.id=x.permission_id where x.id=p_stop;
  if subject is null then raise exception 'stop unavailable' using errcode='PT409',detail='posting_route_stop_changed'; end if;
  perform internal.lock_verification_subject(subject);
  select x.* into s from private.posting_route_stops x where x.id=p_stop for update;
  actor:=internal.staff_actor('posting_route:decide'); now_at:=clock_timestamp();
  if s.id is null or s.restored_at is not null or s.restore_proposed_at>now_at-interval '7 days' then
    raise exception 'a proposal is waiting or the stop has ended' using errcode='PT409',detail='posting_route_stop_changed'; end if;
  perform internal.assert_posting_route_staff(actor,subject,'posting_route:decide');
  update private.posting_route_stops set restore_proposed_by=actor,restore_proposed_at=now_at,restore_reason=note where id=s.id;
  insert into private.posting_route_proposal_events(kind,target_id,owner_id,event,actor_id,reason,created_at) values('restore',s.id,subject,'proposed',actor,note,now_at);
  return jsonb_build_object('stop_id',s.id,'status','proposed','proposed_at',now_at);
end;
$function$;
alter function internal.propose_posting_route_restore(uuid,text) owner to postgres;
revoke all on function internal.propose_posting_route_restore(uuid,text) from public;
