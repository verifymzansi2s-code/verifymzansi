-- Reviewed rollback for updates/20261231002500_posting_route_gate.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so; prefer a forward fix. The website needs no change. It
-- puts back the four earlier bodies, so only an accepted ID review allows
-- posting. It refuses (55000) once anything was recorded for a posting route:
-- an approval, a history entry or a setting other than off. It also refuses
-- once one of the four functions has another body, setting or grant, or another
-- function than the ones of this update and of
-- 20261226024500_posting_route_base.sql names a posting route object; fix
-- forward then. The rollback of that base update
-- refuses while this update is applied: run this one first.
begin;
set local lock_timeout='5s';

do $$
declare fn record; dependants text;
begin
  if to_regclass('private.posting_route_settings') is null or to_regclass('private.posting_route_mode_events') is null
    or to_regclass('private.posting_route_permissions') is null
    or to_regclass('private.posting_route_permission_events') is null then
    raise exception 'posting route gate rollback precondition: the posting route base update is not applied' using errcode='55000';
  end if;
  -- Hold the four functions until the end: this rewrites each one's catalogue
  -- row with the setting it already has, so another transaction that replaces
  -- one of them waits or stops, and what is checked below is what is replaced.
  for fn in select to_regprocedure(v.signature) as signature from (values
      ('internal.posting_permission_key(uuid,uuid)'),
      ('internal.assert_posting_verification_ready(uuid,boolean)'),
      ('internal.get_owner_verification_readiness()'),
      ('internal.release_frontend_content_hold(uuid,integer,text)')
    ) v(signature) where to_regprocedure(v.signature) is not null loop
    if (select p.proisstrict from pg_proc p where p.oid=fn.signature) then
      raise exception 'posting route gate rollback precondition: the settings or grants of % were changed',fn.signature using errcode='55000';
    end if;
    execute format('alter function %s called on null input',fn.signature);
  end loop;
  for fn in select * from (values
      ('internal.posting_permission_key(uuid,uuid)','ee441ba79668a66eaae5900c597001d9',false,false),
      ('internal.assert_posting_verification_ready(uuid,boolean)','757b549981a9a93dec929c81c890ef2b',false,false),
      ('internal.get_owner_verification_readiness()','961a48161dafda3327c51652257eaae9',true,true),
      ('internal.release_frontend_content_hold(uuid,integer,text)','099c9915eee1b29047add1d253953ef2',true,false)
    ) v(signature,own,definer,members) loop
    if (select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(fn.signature))
        is distinct from fn.own then
      raise exception 'posting route gate rollback precondition: % is not the body of this update; fix forward',fn.signature
        using errcode='55000';
    end if;
    -- The definitions below would put back settings or grants that a later
    -- update changed on purpose.
    if not exists(select 1 from pg_proc p where p.oid=to_regprocedure(fn.signature)
        and pg_get_userbyid(p.proowner)='postgres' and p.prosecdef=fn.definer and p.provolatile='v'
        and p.proconfig=array['search_path=pg_catalog'])
      or exists(select 1 from (values('anon'),('authenticated'),('service_role')) r(role)
        where has_function_privilege(r.role,to_regprocedure(fn.signature),'execute')
          <> (fn.members and r.role='authenticated')
          or has_function_privilege(r.role,to_regprocedure(fn.signature),'execute with grant option')) then
      raise exception 'posting route gate rollback precondition: the settings or grants of % were changed; fix forward',fn.signature
        using errcode='55000';
    end if;
  end loop;
  -- Postgres does not record which functions a function body calls.
  select string_agg(p.oid::regprocedure::text,', ' order by p.oid::regprocedure::text) into dependants
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in('api','internal','private','public')
      and coalesce(pg_get_function_sqlbody(p.oid),p.prosrc) ~* 'posting_route|posting_permission_key'
      and p.oid not in(select to_regprocedure(v.signature)::oid from (values
        ('internal.posting_permission_key(uuid,uuid)'),
        ('internal.assert_posting_verification_ready(uuid,boolean)'),
        ('internal.get_owner_verification_readiness()'),
        ('internal.release_frontend_content_hold(uuid,integer,text)'),
        ('internal.posting_route_mode(text)'),
        ('internal.get_posting_route_settings()'),
        ('api.get_posting_route_settings()'),
        ('internal.set_posting_route_mode(text,text,text)'),
        ('api.set_posting_route_mode(text,text,text)')
      ) v(signature) where to_regprocedure(v.signature) is not null);
  if dependants is not null then
    raise exception 'posting route gate rollback precondition: other functions use the posting routes: %; fix forward',dependants
      using errcode='55000';
  end if;
  -- Nothing may be recorded between the check and the end of the rollback.
  lock table private.posting_route_settings,private.posting_route_mode_events,private.posting_route_permissions,
    private.posting_route_permission_events in share row exclusive mode;
  if exists(select 1 from private.posting_route_permissions) or exists(select 1 from private.posting_route_permission_events)
    or exists(select 1 from private.posting_route_mode_events)
    or exists(select 1 from private.posting_route_settings s where s.mode<>'off') then
    raise exception 'posting route gate rollback precondition: posting route records exist; keep them and fix forward'
      using errcode='55000';
  end if;
end$$;

CREATE OR REPLACE FUNCTION internal.posting_permission_key(p_owner uuid, p_post uuid)
 RETURNS text
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  -- An accepted ID review always comes first, whatever the post. Otherwise a
  -- running approval on an open route, while the account, phone, area and (for
  -- a company) sign-in email are still the ones checked. A post must be the
  -- owner's business post in the approved city, and so must the post it edits.
  -- Company posts get no key here.
  select coalesce(internal.current_verified_identity(p_owner),(
    select r.route_key from private.posting_route_permissions r
    where r.owner_id=p_owner and internal.posting_route_mode(r.route) in ('existing_only','on')
      and r.ended_at is null and r.stopped_at is null and r.paused_at is null
      and r.granted_at<=clock_timestamp() and r.expires_at>clock_timestamp()
      and exists(select 1 from private.current_account_access a where a.id=p_owner)
      and exists(select 1 from private.verification_phone_proofs h where h.owner_id=p_owner and h.revoked_at is null
        and h.phone=r.phone)
      and exists(select 1 from private.verification_localities l where l.owner_id=p_owner)
      and (r.route='shop_visit' or exists(select 1 from auth.users u where u.id=p_owner
        and u.email_confirmed_at is not null and lower(u.email)=r.sign_in_email))
      and (p_post is null or (r.route='shop_visit' and exists(select 1 from private.posts p
        left join private.posts o on o.id=p.edit_of
        where p.id=p_post and p.owner_id=p_owner and p.kind='business' and p.city_id=r.city_id
          and (p.edit_of is null or (o.owner_id=p_owner and o.kind='business' and o.city_id=r.city_id)))))));
$function$;
alter function internal.posting_permission_key(uuid,uuid) owner to postgres;
revoke all on function internal.posting_permission_key(uuid,uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.assert_posting_verification_ready(p_post_id uuid, p_staff boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid; owner uuid; ready boolean;
begin
  if p_staff is null then raise exception 'caller context required' using errcode='22023'; end if;
  actor:=case when p_staff then internal.staff_actor('post:moderate') else internal.price_draft_actor() end;
  select p.owner_id into owner from private.posts p where p.id=p_post_id;
  ready:=internal.current_verified_identity(owner) is not null;
  -- No new verification/evidence locks beneath post/media locks. Read canonical
  -- current facts and rederive the real caller before a data-dependent refusal.
  actor:=case when p_staff then internal.staff_actor('post:moderate') else internal.price_draft_actor() end;
  if owner is null then raise exception 'post unavailable' using errcode='22023'; end if;
  -- Staff never publish their own post, except in single-administrator mode
  -- (internal.queue_conflict).
  if (not p_staff and owner<>actor) or (p_staff and internal.queue_conflict(actor, p_post_id, null)) then
    raise exception 'caller cannot publish this post' using errcode='42501';
  end if;
  if not ready then
    raise exception 'complete identity verification before posting' using errcode='42501',
      detail='posting_verification_required';
  end if;
end;
$function$;
alter function internal.assert_posting_verification_ready(uuid,boolean) owner to postgres;
revoke all on function internal.assert_posting_verification_ready(uuid,boolean) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.get_owner_verification_readiness()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); result jsonb;
begin
  with facts as materialized (
    select internal.current_verified_identity(actor) is not null as verified,
      exists(select 1 from private.verification_phone_proofs p
        where p.owner_id=actor and p.revoked_at is null) as phone,
      exists(select 1 from private.verification_localities l
        where l.owner_id=actor) as locality
  )
  select jsonb_build_object(
    'verification_ready',f.verified and f.phone and f.locality,
    'phone_verified',f.phone,'locality_confirmed',f.locality
  ) into result from facts f;
  -- Canonical readiness is VOLATILE; the conservative conjunction guarantees
  -- the DTO implication even across concurrent proof transitions. It is a
  -- current observation, never permission for a later submit command.
  perform internal.price_draft_actor();
  return result;
end;
$function$;
alter function internal.get_owner_verification_readiness() owner to postgres;
revoke all on function internal.get_owner_verification_readiness() from public, anon, authenticated, service_role;
grant execute on function internal.get_owner_verification_readiness() to authenticated;

CREATE OR REPLACE FUNCTION internal.release_frontend_content_hold(p_hold uuid, p_expected_version integer, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('content:restore');target uuid;subject uuid;h private.frontend_content_holds;
  post private.posts;state private.frontend_post_hold_state;review_reason text;did_restore boolean:=false;
  funded timestamptz;
begin
  review_reason:=internal.retention_reason(p_reason);
  select x.post_id,x.account_id into target,subject from private.frontend_content_holds x where x.id=p_hold;
  if not found then raise exception 'content hold unavailable' using errcode='PT409';end if;
  perform internal.lock_verification_subject(subject);
  select * into post from private.posts where id=target for update;
  select * into h from private.frontend_content_holds where id=p_hold for update;

  actor:=internal.staff_actor('content:restore');
  if actor=subject or actor=h.actor_id or actor=h.reporter_id then raise exception 'independent restoration reviewer required' using errcode='42501';end if;
  if h.released_at is not null then
    if h.released_by=actor and h.release_reason=review_reason and h.version=p_expected_version+1 then return jsonb_build_object('hold_id',h.id,'status','released','restored',h.restored,'reused',true);end if;
    raise exception 'content hold release changed' using errcode='PT409';
  end if;
  if h.version is distinct from p_expected_version or h.version>=2147483647 then raise exception 'represented content hold changed' using errcode='PT409';end if;
  update private.frontend_content_holds set version=version+1,released_at=clock_timestamp(),released_by=actor,release_reason=review_reason where id=h.id;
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
        and internal.current_verified_identity(subject) is not null and exists(select 1 from private.frontend_restorable_posts x where x.id=target) then
        update private.posts set status='live',status_reason=state.prior_reason,revision=revision+1 where id=target;
        perform internal.write_post_projection(target);did_restore:=true;
      else
        update private.posts set status_reason=case when state.prior_status='paused' then state.prior_reason else 'staff_review_cleared' end,revision=revision+1 where id=target;
      end if;
    end if;
    delete from private.frontend_post_hold_state where post_id=target;
  end if;
  update private.frontend_content_holds set restored=did_restore where id=h.id;
  perform internal.staff_actor('content:restore');
  return jsonb_build_object('hold_id',h.id,'status','released','restored',did_restore);
end$function$;
alter function internal.release_frontend_content_hold(uuid,integer,text) owner to postgres;
revoke all on function internal.release_frontend_content_hold(uuid,integer,text) from public, anon, authenticated, service_role;

commit;
