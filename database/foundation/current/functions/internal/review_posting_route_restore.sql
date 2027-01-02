-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.review_posting_route_restore(p_stop uuid, p_proposed_at timestamp with time zone, p_approve boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:decide'); subject uuid; s private.posting_route_stops; now_at timestamptz; v record;
  released integer:=0; shown integer:=0;
begin
  if p_approve is null then raise exception 'decision required' using errcode='22023'; end if;
  select r.owner_id into subject from private.posting_route_stops x join private.posting_route_permissions r on r.id=x.permission_id where x.id=p_stop;
  if subject is null then raise exception 'stop unavailable' using errcode='PT409',detail='posting_route_stop_changed'; end if;
  perform internal.lock_verification_subject(subject);
  perform 1 from private.posts p where p.id in(select h.post_id from private.posting_route_stop_holds x
    join private.frontend_content_holds h on h.id=x.hold_id where x.stop_id=p_stop) order by p.id for update;
  select x.* into s from private.posting_route_stops x where x.id=p_stop for update;
  actor:=internal.staff_actor('posting_route:decide'); now_at:=clock_timestamp();
  if s.id is null or s.restored_at is not null or s.restore_proposed_at is null or s.restore_proposed_at is distinct from p_proposed_at
    or s.restore_proposed_at<=now_at-interval '7 days' then
    raise exception 'proposal expired or changed' using errcode='PT409',detail='posting_route_stop_changed'; end if;
  perform internal.assert_posting_route_staff(actor,subject,'posting_route:decide');
  if not p_approve then
    update private.posting_route_stops set restore_proposed_by=null,restore_proposed_at=null,restore_reason=null where id=s.id;
    insert into private.posting_route_proposal_events(kind,target_id,owner_id,event,actor_id,created_at) values('restore',s.id,subject,'rejected',actor,now_at);
    return jsonb_build_object('stop_id',s.id,'status','rejected');
  end if;
  -- Two different people, and the first one may still do this.
  if internal.posting_route_related(actor,s.restore_proposed_by) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  perform internal.assert_posting_route_staff(s.restore_proposed_by,subject,'posting_route:decide');
  update private.posting_route_stops set restored_by=actor,restored_at=now_at where id=s.id;
  -- An approval that ended meanwhile stays ended; only its posts are released.
  update private.posting_route_permissions set stopped_at=null,stop_reason=null where id=s.permission_id and ended_at is null;
  insert into private.posting_route_permission_events(permission_id,event,actor_id,reason)
    values(s.permission_id,'restored',actor,s.restore_reason);
  -- A post is shown again only if its owner may post now and nothing else hides it.
  for v in select h.id from private.posting_route_stop_holds x join private.frontend_content_holds h on h.id=x.hold_id
      where x.stop_id=s.id and h.released_at is null order by h.post_id,h.id for update of h loop
    released:=released+1;
    if internal.lift_frontend_content_hold(v.id,actor,s.restore_reason) then shown:=shown+1; end if;
  end loop;
  -- Last, after every wait: both may still do this.
  perform internal.staff_actor('posting_route:decide');
  perform internal.assert_posting_route_staff(actor,subject,'posting_route:decide');
  perform internal.assert_posting_route_staff(s.restore_proposed_by,subject,'posting_route:decide');
  if internal.posting_route_related(actor,s.restore_proposed_by) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  return jsonb_build_object('stop_id',s.id,'status','restored','posts_released',released,'posts_shown',shown);
end;
$function$;
alter function internal.review_posting_route_restore(uuid,timestamp with time zone,boolean) owner to postgres;
revoke all on function internal.review_posting_route_restore(uuid,timestamp with time zone,boolean) from public;
