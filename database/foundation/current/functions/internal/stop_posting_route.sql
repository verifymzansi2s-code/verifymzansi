-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.stop_posting_route(p_permission uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:review'); note text; subject uuid; r private.posting_route_permissions;
  stop uuid:=gen_random_uuid(); now_at timestamptz; post private.posts; v record; hold uuid; hidden integer:=0;
begin
  -- One staff member stops an approval for risk, at once; two restore it. So
  -- only the account itself and staff without a current ID review are refused
  -- here, not who knows it.
  note:=internal.posting_route_reason(p_reason);
  select x.owner_id into subject from private.posting_route_permissions x where x.id=p_permission;
  if subject is null then raise exception 'approval unavailable' using errcode='PT409',detail='posting_route_stop_changed'; end if;
  perform internal.lock_verification_subject(subject);
  select x.* into r from private.posting_route_permissions x where x.id=p_permission for update;
  actor:=internal.staff_actor('posting_route:review'); now_at:=clock_timestamp();
  if actor=subject or internal.same_identity(actor,subject) or internal.current_verified_identity(actor) is null then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  if r.id is null or r.ended_at is not null or r.stopped_at is not null then
    raise exception 'this approval is not running' using errcode='PT409',detail='posting_route_stop_changed'; end if;
  update private.posting_route_permissions set stopped_at=now_at,stop_reason=note where id=r.id;
  insert into private.posting_route_permission_events(permission_id,event,actor_id,reason) values(r.id,'stopped',actor,note);
  insert into private.posting_route_stops(id,permission_id,stopped_by,stopped_at,reason) values(stop,r.id,actor,now_at,note);
  -- Every post that is shown or paused is hidden with a staff hold, as a
  -- reported post is. The member reads the sentence below, never the reason.
  for v in select p.id from private.posts p where p.owner_id=subject and p.edit_of is null and p.status in('live','paused') order by p.id loop
    select p.* into post from private.posts p where p.id=v.id for update;
    if post.status is null or post.status not in('live','paused') then continue; end if;
    insert into private.frontend_post_hold_state as s(post_id,prior_status,prior_reason,hidden_revision)
      values(post.id,post.status,post.status_reason,least(post.revision,2147483646)+1)
      on conflict(post_id) do update set content_changed=s.content_changed or s.hidden_revision<>post.revision,hidden_revision=excluded.hidden_revision;
    update private.posts set status='paused',status_reason='staff_hidden',revision=least(revision,2147483646)+1 where id=post.id;
    update private.post_search_documents set is_visible=false where post_id=post.id;
    hold:=gen_random_uuid();
    insert into private.frontend_content_holds(id,post_id,account_id,actor_id,reporter_id,reason,applied_at)
      values(hold,post.id,subject,actor,null,'We are checking the approval of this business again.',now_at);
    insert into private.posting_route_stop_holds(hold_id,stop_id) values(hold,stop);
    hidden:=hidden+1;
  end loop;
  -- A post that ended before the stop never returns without a new review.
  delete from private.frontend_post_approval_snapshots a using private.posts p
    where p.id=a.post_id and p.owner_id=subject and p.status not in('live','paused');
  perform internal.staff_actor('posting_route:review');
  if internal.current_verified_identity(actor) is null then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  return jsonb_build_object('stop_id',stop,'permission_id',r.id,'status','stopped','posts_hidden',hidden);
end;
$function$;
alter function internal.stop_posting_route(uuid,text) owner to postgres;
revoke all on function internal.stop_posting_route(uuid,text) from public;
