-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.lift_frontend_content_hold(p_hold uuid, p_actor uuid, p_reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare h private.frontend_content_holds;post private.posts;state private.frontend_post_hold_state;did_restore boolean:=false;
  target uuid;subject uuid;funded timestamptz;
begin
  -- The release of one hold, decided and locked by the caller: the account, the
  -- post and the hold, in that order.
  select * into strict h from private.frontend_content_holds where id=p_hold;
  target:=h.post_id;subject:=h.account_id;
  select * into post from private.posts where id=target;
  update private.frontend_content_holds set version=version+1,released_at=clock_timestamp(),released_by=p_actor,release_reason=p_reason where id=h.id;
  if not exists(select 1 from private.frontend_content_holds x where x.post_id=target and x.released_at is null) then
    -- A paid post whose slot ran on in a renewal while it was held
    -- (20261114093742): its end date first catches up with the slot's run,
    -- so it is restored (or kept) with the days it has, not expired at once.
    if post.kind<>'event' then
      select max(f.funded_until) into funded from internal.post_funding(target) f;
      if funded>clock_timestamp() and post.visible_until is distinct from funded then
        update private.posts set visible_until=funded where id=target returning * into post;
        update private.post_search_documents set visible_until=funded where post_id=target;
      end if;
    end if;
    select * into state from private.frontend_post_hold_state where post_id=target for update;
    if post.status='paused' and post.status_reason='staff_hidden' and post.revision<2147483647 then
      if not state.content_changed and post.revision=state.hidden_revision and state.prior_status='live'
        and internal.posting_permission_key(subject,target) is not null
        and (select s.basis from private.frontend_post_approval_snapshots s where s.post_id=target) is not distinct from internal.posting_basis(subject)
        and exists(select 1 from private.frontend_restorable_posts x where x.id=target) then
        update private.posts set status='live',status_reason=state.prior_reason,revision=revision+1 where id=target;
        perform internal.write_post_projection(target);did_restore:=true;
      else
        update private.posts set status_reason=case when state.prior_status='paused' then state.prior_reason else 'staff_review_cleared' end,revision=revision+1 where id=target;
      end if;
    elsif post.status='paused' and post.status_reason='staff_hidden' then
      -- No revision is left, so it stays paused; it no longer says staff hid it.
      update private.posts set status_reason='staff_review_cleared' where id=target;
    end if;
    delete from private.frontend_post_hold_state where post_id=target;
  end if;
  update private.frontend_content_holds set restored=did_restore where id=h.id;
  return did_restore;
end;
$function$;
alter function internal.lift_frontend_content_hold(uuid,uuid,text) owner to postgres;
revoke all on function internal.lift_frontend_content_hold(uuid,uuid,text) from public;
