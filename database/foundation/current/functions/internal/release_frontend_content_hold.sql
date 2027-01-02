-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.release_frontend_content_hold(p_hold uuid, p_expected_version integer, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('content:restore');target uuid;subject uuid;h private.frontend_content_holds;
  review_reason text;did_restore boolean;
begin
  review_reason:=internal.retention_reason(p_reason);
  select x.post_id,x.account_id into target,subject from private.frontend_content_holds x where x.id=p_hold;
  if not found then raise exception 'content hold unavailable' using errcode='PT409';end if;
  perform internal.lock_verification_subject(subject);
  perform 1 from private.posts where id=target for update;
  select * into h from private.frontend_content_holds where id=p_hold for update;

  actor:=internal.staff_actor('content:restore');
  if actor=subject or actor=h.actor_id or actor=h.reporter_id then raise exception 'independent restoration reviewer required' using errcode='42501';end if;
  if h.released_at is not null then
    if h.released_by=actor and h.release_reason=review_reason and h.version=p_expected_version+1 then return jsonb_build_object('hold_id',h.id,'status','released','restored',h.restored,'reused',true);end if;
    raise exception 'content hold release changed' using errcode='PT409';
  end if;
  if h.version is distinct from p_expected_version or h.version>=2147483647 then raise exception 'represented content hold changed' using errcode='PT409';end if;
  -- Hidden by the stop of a posting route approval: two staff members decide.
  if exists(select 1 from private.posting_route_stop_holds x join private.posting_route_stops s on s.id=x.stop_id
      where x.hold_id=h.id and s.restored_at is null) then
    raise exception 'two staff members restore this approval first' using errcode='PT409',detail='posting_route_stop_open'; end if;
  did_restore:=internal.lift_frontend_content_hold(h.id,actor,review_reason);
  perform internal.staff_actor('content:restore');
  return jsonb_build_object('hold_id',h.id,'status','released','restored',did_restore);
end$function$;
alter function internal.release_frontend_content_hold(uuid,integer,text) owner to postgres;
revoke all on function internal.release_frontend_content_hold(uuid,integer,text) from public;
