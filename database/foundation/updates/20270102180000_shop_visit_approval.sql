-- Shop visits: the calls, the approval, its renewal, a change of phone number and
-- the second look (2 January 2027). Both routes stay off
-- and no other setting can be stored. 13 new internal functions, none with a grant:
-- nobody can call one until a later update gives it a door.
--
-- One column: private.frontend_post_approval_snapshots.basis, the approval of a
-- posting route an account posted on when its post was approved; empty for an
-- account with an accepted ID review. A post returns without a new review only
-- while that is the same. Every row is empty today and stays so while the routes
-- are off, so for members nothing changes.
-- Ten replaced bodies; no argument, result or grant changes:
-- 1. internal.capture_frontend_post_approval writes it.
-- 2. internal.execute_my_frontend_post_action and
--    internal.lift_frontend_content_hold compare it.
-- 3. internal.manage_plan_member (accepting an invitation) and
--    internal.give_free_credit wait for an approval of the same account.
-- 4. internal.create_verification_phone_challenge and
--    internal.finalize_verification_phone: one change that an administrator opened.
-- 5. internal.run_slot_renewals: no renewal reminder past the end of an approval.
-- 6. internal.confirm_verification_locality: the town stays while a booked visit is open.
-- 7. internal.posting_route_retention_step: posts are paused when an approval runs out.
--
-- ORDER: after 20270102150000_shop_visit_steps.sql; apply first, then merge.
-- The live website works with it unchanged.
-- It refuses with 55000 unless every function listed that it calls has its
-- reviewed body, owner, security mode, volatility, search path and grants, and
-- the tables and the staff history view are as reviewed, or all of this update
-- is present, unchanged. The first run also refuses when an approval exists or a
-- route is open. So it may be run again, but never over a later change.
-- Read-only preflight: ../preflight/20270102180000_shop_visit_approval.check.sql.
-- Rollback: ../rollback/20270102180000_shop_visit_approval.down.sql.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare fn record; body text; tables text; waiting boolean:=true; done boolean:=true;
begin
  -- Hold the functions until the end: this rewrites each one's catalogue row
  -- with the setting it already has, so another transaction that replaces one of
  -- them waits or stops, and what is checked below is what is replaced.
  for fn in select to_regprocedure(v.signature) as signature from (values
      ('internal.capture_frontend_post_approval()'),
      ('internal.execute_my_frontend_post_action(uuid,uuid,integer,text,text,text)'),
      ('internal.lift_frontend_content_hold(uuid,uuid,text)'),
      ('internal.manage_plan_member(uuid,text,text)'),
      ('internal.give_free_credit(text,integer,integer,text)'),
      ('internal.create_verification_phone_challenge(uuid,text,text)'),
      ('internal.finalize_verification_phone(uuid,uuid,text)'),
      ('internal.confirm_verification_locality(text,text)'),
      ('internal.posting_route_retention_step(text,uuid,uuid)'),
      ('internal.run_slot_renewals(integer)'),
      ('internal.posting_route_account_clear(uuid)'),
      ('internal.posting_basis(uuid)'),
      ('internal.pause_posting_route_posts(uuid)'),
      ('internal.posting_route_details_held(uuid)'),
      ('internal.view_posting_route_photo(uuid,uuid)'),
      ('internal.record_posting_route_call(uuid,integer,text,boolean,text)'),
      ('internal.choose_posting_route_spot_check(uuid)'),
      ('internal.approve_posting_route_visit(uuid,integer)'),
      ('internal.invite_posting_route_renewal(uuid)'),
      ('internal.open_posting_route_phone_change(uuid,text)'),
      ('internal.posting_route_phone_change_open(uuid)'),
      ('internal.record_posting_route_spot_check(uuid,boolean,text)'),
      ('internal.end_posting_route_approval(uuid,text)')
    ) v(signature) where to_regprocedure(v.signature) is not null loop
    if (select p.proisstrict from pg_proc p where p.oid=fn.signature) then
      raise exception 'shop visit approval precondition: the settings or grants of % were changed',fn.signature using errcode='55000';
    end if;
    execute format('alter function %s called on null input',fn.signature);
  end loop;
  for fn in select * from (values
      ('internal.capture_frontend_post_approval()','b5a03ac6080892c1ee8f6f7f261d5fa6','091d2103843c3ea8cedd6c9b501b7d2b',true,'','vv'),
      ('internal.execute_my_frontend_post_action(uuid,uuid,integer,text,text,text)','e5340558846c62f3542344333ede7a13','5484a6e4d24fed60784aa0b8e6988b6f',true,'authenticated','vv'),
      ('internal.lift_frontend_content_hold(uuid,uuid,text)','2047c21613b05a62ba69cbe4d5cfad63','cdd8179189715a25c51d5546c9abc19f',false,'','vv'),
      ('internal.manage_plan_member(uuid,text,text)','9926fcbd4311ab4bf1a55c796c69a5f1','f031254efd8633995241d9e2501b30b1',true,'authenticated','vv'),
      ('internal.give_free_credit(text,integer,integer,text)','e883d90c03704304dec1321f365c0f0a','346399cd2e25f77c63d780be5fb57f79',true,'authenticated','vv'),
      ('internal.create_verification_phone_challenge(uuid,text,text)','ba09d4443ff6f61787a12f80bd07e6c8','cb6ec4a1e11994532f2958355815842b',true,'service_role','vv'),
      ('internal.finalize_verification_phone(uuid,uuid,text)','ee0f0b3ff5a0b1f335e673e4f33f72e7','5d82d5a5fd81273a42f58de82315fc4d',true,'service_role','vv'),
      ('internal.confirm_verification_locality(text,text)','5ea492873789b57cd54b0ff7bcfe07e8','5b75cd023d02e22fabaf787c0ff882c3',true,'authenticated','vv'),
      ('internal.posting_route_retention_step(text,uuid,uuid)','6df82ee67e9e65ec651a9b945dd0dfbb','53a69c56b19578181962207b53365b6e',false,'','vv'),
      ('internal.run_slot_renewals(integer)','743a4aed375e1f401142000ebe09fd22','e1b4e3334d41d439a011b12ab6f3a750',true,'service_role','vv'),
      ('internal.staff_actor(text)','269f0871f156f57c029cedcab72f6c3f','269f0871f156f57c029cedcab72f6c3f',true,'','vv'),
      ('internal.price_draft_actor()','2c1b68ea7020dd0f70b7a3b069e6682d','2c1b68ea7020dd0f70b7a3b069e6682d',true,'','vv'),
      ('internal.lock_evidence_subject(uuid)','3ef77cf81542607c0ba91f6687255f01','3ef77cf81542607c0ba91f6687255f01',false,'','vv'),
      ('internal.current_verified_identity(uuid)','21ddcbe302db51a56431583aedae6957','21ddcbe302db51a56431583aedae6957',false,'','vv'),
      ('internal.posting_permission_key(uuid,uuid)','e68443e62e1e9a76d40ab6b4a264c0a6','e68443e62e1e9a76d40ab6b4a264c0a6',false,'','vv'),
      ('internal.posting_route_text(text,integer,integer)','26f65aff8c50dc6fb226d4339690b85a','26f65aff8c50dc6fb226d4339690b85a',false,'','vv'),
      ('internal.lock_posting_route_case(uuid,integer)','20cf6e66d50860b663667b066982f5ee','20cf6e66d50860b663667b066982f5ee',false,'','vv'),
      ('internal.assert_posting_route_visit_open(boolean)','69c38746871038ce775f4ac417bfb8a1','69c38746871038ce775f4ac417bfb8a1',false,'','vv'),
      ('internal.join_posting_route_case(uuid,uuid,uuid,text)','bf45435eb6fdb195cc11313b2fd7ef16','bf45435eb6fdb195cc11313b2fd7ef16',false,'','vv'),
      ('internal.posting_route_related(uuid,uuid)','d5cb811b5568d9abff6b0bad94e3ec43','d5cb811b5568d9abff6b0bad94e3ec43',false,'','ss'),
      ('internal.end_posting_route_case(uuid,text,text,uuid)','8bcee1063dc20bc7779e2d7cfd12d0dd','8bcee1063dc20bc7779e2d7cfd12d0dd',false,'','vv'),
      ('internal.posting_route_permission_guard()','d5276625071e59269d11098f087cc28a','d5276625071e59269d11098f087cc28a',false,'','vv'),
      ('internal.posting_route_identity_guard()','180515d705c16eaeef80365c00b4f466','180515d705c16eaeef80365c00b4f466',false,'','vv'),
      ('internal.frontend_post_approval_digest(uuid)','dc7bd9a876590c0f8dff3f59e35736c9','dc7bd9a876590c0f8dff3f59e35736c9',false,'','ss'),
      ('internal.end_posting_route(uuid,text)','ce6f228ce471c722e8c4eb5c9839dbc2','ce6f228ce471c722e8c4eb5c9839dbc2',false,'','vv'),
      ('internal.stop_posting_route(uuid,text)','bbbcff0a993f33b66b95ea95b5fd8809','bbbcff0a993f33b66b95ea95b5fd8809',false,'','vv'),
      ('internal.posting_route_reason(text)','1256fa235c06ba8a47fbe2a1979e3a60','1256fa235c06ba8a47fbe2a1979e3a60',false,'','vv'),
      ('internal.assert_posting_route_staff(uuid,uuid,text)','13f4c6f1584db8630bf9342f38746aaf','13f4c6f1584db8630bf9342f38746aaf',false,'','vv'),
      ('internal.posting_route_took_part(uuid,uuid,text)','621a6bb5be2dfd67f44b6de43c89cb98','621a6bb5be2dfd67f44b6de43c89cb98',false,'','vv'),
      ('internal.posting_route_held(uuid)','49fa90eb08a9db58b6d97ad2d068a1b1','49fa90eb08a9db58b6d97ad2d068a1b1',false,'','ss'),
      ('internal.slot_package_now(uuid)','a561555c6a51e7b33dfe29dbc55f32de','a561555c6a51e7b33dfe29dbc55f32de',false,'','ss'),
      ('internal.slot_approval_ends(uuid)','6a96ae9eb99a135f851d521000975bc0','6a96ae9eb99a135f851d521000975bc0',false,'','vv'),
      ('internal.posting_route_account_clear(uuid)',null::text,'180d5004e367de9923254086b8ac6e9c',false,'','vv'),
      ('internal.posting_basis(uuid)',null::text,'a1602ec5cc6c3dc66cb0e63cade2123d',false,'','vv'),
      ('internal.pause_posting_route_posts(uuid)',null::text,'524926c0485647664799c1ce7e643e78',false,'','vv'),
      ('internal.posting_route_details_held(uuid)',null::text,'2ef7346a8a165ce974288bf10b5ad500',false,'','vv'),
      ('internal.view_posting_route_photo(uuid,uuid)',null::text,'cbe96f2324b84d1cf32c878a7e48a2ee',false,'','vv'),
      ('internal.record_posting_route_call(uuid,integer,text,boolean,text)',null::text,'a9594cc123b178427b5a9e03e1708c2e',false,'','vv'),
      ('internal.choose_posting_route_spot_check(uuid)',null::text,'f1a4b7d36963cc20053779683966a19c',false,'','vv'),
      ('internal.approve_posting_route_visit(uuid,integer)',null::text,'3940e4f2641a928c17969bfb904fb2e2',false,'','vv'),
      ('internal.invite_posting_route_renewal(uuid)',null::text,'10048654dc220b89c5b6657c7f26f460',false,'','vv'),
      ('internal.open_posting_route_phone_change(uuid,text)',null::text,'8816faf46ab3e86a539e5f6e92e8865d',false,'','vv'),
      ('internal.posting_route_phone_change_open(uuid)',null::text,'a1c1372eba80d7fc798134c1c611bb1a',false,'','vv'),
      ('internal.record_posting_route_spot_check(uuid,boolean,text)',null::text,'a01616144519ee554a76411d91a79e05',false,'','vv'),
      ('internal.end_posting_route_approval(uuid,text)',null::text,'ce0ea353a413763a7edf3098b444c4a2',false,'','vv')
    ) v(signature,reviewed,applied,definer,member,volatility) loop
    select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p where p.oid=to_regprocedure(fn.signature);
    waiting:=waiting and body is not distinct from fn.reviewed;
    done:=done and body is not distinct from fn.applied;
    if body is distinct from fn.reviewed and body is distinct from fn.applied then
      raise exception 'shop visit approval precondition: % is not the reviewed body (%)',fn.signature,coalesce(body,'missing') using errcode='55000';
    end if;
    -- "create or replace" and the grants below would put these back silently.
    if body is not null and (not exists(select 1 from pg_proc p where p.oid=to_regprocedure(fn.signature)
        and pg_get_userbyid(p.proowner)='postgres' and p.prosecdef=fn.definer and not p.proisstrict
        and p.provolatile=substr(fn.volatility,case when md5(replace(p.prosrc,E'\r\n',E'\n'))=fn.applied then 2 else 1 end,1)::"char"
        and p.proconfig=array['search_path=pg_catalog'])
      or exists(select 1 from (values('anon'),('authenticated'),('service_role')) r(role)
        where has_function_privilege(r.role,to_regprocedure(fn.signature),'execute') <> (fn.member=r.role)
          or has_function_privilege(r.role,to_regprocedure(fn.signature),'execute with grant option'))) then
      raise exception 'shop visit approval precondition: the settings or grants of % were changed',fn.signature using errcode='55000';
    end if;
  end loop;
  tables:=(select md5(string_agg(x.line,E'\n' order by x.line collate "C")) from (
      select 'column '||c.relname||'.'||a.attname||' '||format_type(a.atttypid,a.atttypmod)||' '||a.attnotnull||' '||coalesce(pg_get_expr(d.adbin,d.adrelid),'') as line
        from pg_class c join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
          left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
        where c.relnamespace='private'::regnamespace and c.relname in ('frontend_post_approval_snapshots','posting_route_cases','posting_route_case_calls','posting_route_permissions','posting_route_identities','posting_route_permission_events','posting_route_settings') and c.relkind='r'
      union all select 'table '||c.relname||' '||c.relrowsecurity||' '||pg_get_userbyid(c.relowner)||' '||
          exists(select 1 from unnest(array['anon','authenticated','service_role']) r(role) where has_any_column_privilege(r.role,c.oid,'select,insert,update,references')
            or has_table_privilege(r.role,c.oid,'delete,truncate,trigger'))
        from pg_class c where c.relnamespace='private'::regnamespace and c.relname in ('frontend_post_approval_snapshots','posting_route_cases','posting_route_case_calls','posting_route_permissions','posting_route_identities','posting_route_permission_events','posting_route_settings','frontend_staff_nonpayment_audit_events') and c.relkind in ('r','v')
      union all select 'constraint '||k.conname||' '||k.convalidated||' '||pg_get_constraintdef(k.oid) from pg_constraint k
        where k.conrelid in (select c.oid from pg_class c where c.relnamespace='private'::regnamespace and c.relname in ('frontend_post_approval_snapshots','posting_route_cases','posting_route_case_calls','posting_route_permissions','posting_route_identities','posting_route_permission_events','posting_route_settings')) and k.contype<>'n'
      union all select 'index '||pg_get_indexdef(i.indexrelid)||' '||i.indisvalid from pg_index i
        where i.indrelid in (select c.oid from pg_class c where c.relnamespace='private'::regnamespace and c.relname in ('frontend_post_approval_snapshots','posting_route_cases','posting_route_case_calls','posting_route_permissions','posting_route_identities','posting_route_permission_events','posting_route_settings'))
      union all select 'trigger '||t.tgenabled::text||' '||pg_get_triggerdef(t.oid) from pg_trigger t join pg_class c on c.oid=t.tgrelid
        where not t.tgisinternal and c.relnamespace='private'::regnamespace and c.relname in ('frontend_post_approval_snapshots','posting_route_cases','posting_route_case_calls','posting_route_permissions','posting_route_identities','posting_route_permission_events','posting_route_settings')
      union all select 'view '||coalesce(array_to_string(c.reloptions,','),'')||' '||pg_get_viewdef(c.oid) from pg_class c
        where c.relnamespace='private'::regnamespace and c.relname='frontend_staff_nonpayment_audit_events') x);
  if waiting then
    if tables is distinct from 'd30ba5a1d29ec1074a2af4bcfbb1b6e3' then
      raise exception 'shop visit approval precondition: a table or the view is not as reviewed (%)',tables using errcode='55000'; end if;
    if exists(select 1 from private.posting_route_permissions) or exists(select 1 from private.posting_route_settings s where s.mode<>'off') then
      raise exception 'shop visit approval precondition: an approval exists or a route is open' using errcode='55000'; end if;
  elsif not done or tables is distinct from '285c3b258d0845149e26d398f0218b05' then
    raise exception 'shop visit approval precondition: only part of this update is present, or it was changed (%)',coalesce(tables,'missing') using errcode='55000';
  end if;
end$$;

alter table private.frontend_post_approval_snapshots add column if not exists basis uuid;
alter table private.posting_route_permission_events drop constraint posting_route_permission_events_event_check;
alter table private.posting_route_permission_events add constraint posting_route_permission_events_event_check
  check (event in ('granted','renewed','paused','resumed','stopped','restored','ended','phone_opened','phone_changed','spot_chosen','spot_passed','spot_failed'));
alter table private.posting_route_permission_events drop constraint posting_route_permission_events_actor_check;
alter table private.posting_route_permission_events add constraint posting_route_permission_events_actor_check
  check (actor_id is not null or event in ('ended','phone_changed','spot_chosen'));
alter table private.posting_route_permission_events drop constraint posting_route_permission_events_reason_check;
alter table private.posting_route_permission_events add constraint posting_route_permission_events_reason_check
  check ((reason is not null or event in ('granted','renewed','phone_changed','spot_chosen')) and (reason is null or char_length(reason) between 5 and 500));
comment on column private.frontend_post_approval_snapshots.basis is 'The posting route approval the account posted on then; empty for an accepted ID review.';

-- Whether an account may live on a posting route approval alone: at most one
-- Individual slot it bought itself, and nothing else that runs or can still be
-- paid. A post in another place would stay there through that place's renewals.
CREATE OR REPLACE FUNCTION internal.posting_route_account_clear(p_owner uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  return not exists(select 1 from private.entitlements e where e.owner_id=p_owner and e.status<>'revoked' and e.ends_at>clock_timestamp()
      and not (e.source='retail_paid' and e.package_id is null and e.slot_capacity=1))
    and (select count(distinct coalesce(e.slot_id,e.id)) from private.entitlements e where e.owner_id=p_owner and e.status<>'revoked'
      and e.ends_at>clock_timestamp())<=1
    and not exists(select 1 from private.entitlement_members m join private.entitlements e on e.id=m.entitlement_id
      where m.member_id=p_owner and e.status<>'revoked' and e.ends_at>clock_timestamp())
    -- an invitation the member can still accept (internal.get_my_package_options)
    and not exists(select 1 from private.package_team_invites i join private.slot_packages k on k.id=i.package_id
      cross join lateral internal.slot_package_now(k.owner_id) n where i.member_id=p_owner and n.package_id=k.id)
    and not exists(select 1 from private.payments p where p.owner_id=p_owner and p.status='pending'
      and (p.checkout_expires_at>clock_timestamp() or p.checkout_claim_until>clock_timestamp()
        or (p.checkout_url is null and p.created_at>clock_timestamp()-interval '30 minutes')))
    and not exists(select 1 from private.customer_invoices i where i.account_id=p_owner and i.status='issued');
end;
$function$;
alter function internal.posting_route_account_clear(uuid) owner to postgres;
revoke all on function internal.posting_route_account_clear(uuid) from public, anon, authenticated, service_role;

-- Why an account may post now: null for its own accepted ID review, or the
-- posting route approval. Kept with a post's approval.
CREATE OR REPLACE FUNCTION internal.posting_basis(p_owner uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  return (select r.id from private.posting_route_permissions r where r.owner_id=p_owner and r.route_key=internal.posting_permission_key(p_owner,null));
end;
$function$;
alter function internal.posting_basis(uuid) owner to postgres;
revoke all on function internal.posting_basis(uuid) from public, anon, authenticated, service_role;

-- Posts of a shop leave the site when what allowed them is gone: the approval
-- ended, the phone number changed, or a renewal was for another shop. They stay
-- with the member, paused, and return after a new review only.
CREATE OR REPLACE FUNCTION internal.pause_posting_route_posts(p_owner uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare basis_now uuid; v record; paused integer:=0;
begin
  if internal.current_verified_identity(p_owner) is not null then return 0; end if;
  basis_now:=internal.posting_basis(p_owner);
  for v in select p.id from private.posts p left join private.frontend_post_approval_snapshots s on s.post_id=p.id
      where p.owner_id=p_owner and p.edit_of is null and p.status='live' and (basis_now is null or s.basis is distinct from basis_now)
      order by p.id for update of p loop
    update private.posts p set status='paused',status_reason='approval_changed',revision=least(p.revision,2147483646)+1 where p.id=v.id;
    update private.post_search_documents d set is_visible=false where d.post_id=v.id;
    paused:=paused+1;
  end loop;
  return paused;
end;
$function$;
alter function internal.pause_posting_route_posts(uuid) owner to postgres;
revoke all on function internal.pause_posting_route_posts(uuid) from public, anon, authenticated, service_role;

-- The phone number and town written down for a booked visit stay as they are
-- until the visit ended: another one could never be approved.
CREATE OR REPLACE FUNCTION internal.posting_route_details_held(p_owner uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  return exists(select 1 from private.posting_route_cases c where c.owner_id=p_owner and c.ended_at is null and c.details_frozen_at is not null);
end;
$function$;
alter function internal.posting_route_details_held(uuid) owner to postgres;
revoke all on function internal.posting_route_details_held(uuid) from public, anon, authenticated, service_role;

-- 1. Staff of the visit look at one photo; every look is kept.
CREATE OR REPLACE FUNCTION internal.view_posting_route_photo(p_case uuid, p_artifact uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('evidence:view'); x private.posting_route_cases; ph private.posting_route_case_photos;
begin
  x:=internal.lock_posting_route_case(p_case,null);
  actor:=internal.staff_actor('evidence:view');
  if x.visitor_id is distinct from actor then perform internal.join_posting_route_case(x.id,x.owner_id,actor,'oversight'); end if;
  select p.* into ph from private.posting_route_case_photos p join private.evidence_artifacts a on a.id=p.artifact_id
    where p.case_id=x.id and p.artifact_id=p_artifact and a.state='clean' and a.content_sha256=p.content_digest
      and (a.retain_until is null or a.retain_until>clock_timestamp());
  if ph.artifact_id is null then raise exception 'photo not available' using errcode='PT404'; end if;
  insert into private.posting_route_case_events(case_id,event,actor_id,artifact_id) values(x.id,'photo_viewed',actor,ph.artifact_id);
  return jsonb_build_object('case_id',x.id,'artifact_id',ph.artifact_id,'owner_shown',ph.owner_shown,'word',x.visit_word);
end;
$function$;
alter function internal.view_posting_route_photo(uuid,uuid) owner to postgres;
revoke all on function internal.view_posting_route_photo(uuid,uuid) from public, anon, authenticated, service_role;

-- 2. The side that invited calls twice: a number it found itself, and on a later
-- day a video call, after looking at the photo with the owner.
CREATE OR REPLACE FUNCTION internal.record_posting_route_call(p_case uuid, p_version integer, p_kind text, p_confirmed boolean, p_source text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:configure'); x private.posting_route_cases; source_text text; now_at timestamptz;
begin
  if p_kind is null or p_kind not in('number','video') or p_confirmed is null or (p_kind='video' and p_source is not null) then
    raise exception 'a call and its result are required' using errcode='22023'; end if;
  if p_kind='number' then source_text:=internal.posting_route_text(p_source,3,300); end if;
  if p_version is null then raise exception 'the version is required' using errcode='22023'; end if;
  x:=internal.lock_posting_route_case(p_case,p_version);
  actor:=internal.staff_actor('posting_route:configure'); now_at:=clock_timestamp();
  perform internal.assert_posting_route_visit_open(x.renewal_of is not null);
  perform internal.join_posting_route_case(x.id,x.owner_id,actor,'oversight');
  if x.state not in('visited','calling') then
    raise exception 'this shop visit changed' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  if p_kind='video' and ((now_at at time zone 'Africa/Johannesburg')::date<=(x.visit_at at time zone 'Africa/Johannesburg')::date
    or not exists(select 1 from private.posting_route_case_events e join private.posting_route_case_photos p on p.artifact_id=e.artifact_id
      where e.case_id=x.id and p.case_id=x.id and p.owner_shown and e.event='photo_viewed' and e.actor_id=actor and e.created_at>=x.reported_at)) then
    raise exception 'the video call comes on a later day, after looking at the photo with the owner' using errcode='PT409',detail='posting_route_call_early'; end if;
  if p_kind='video' and (select c.confirmed from private.posting_route_case_calls c where c.case_id=x.id and c.kind='number'
      order by c.called_at desc,c.id desc limit 1) is distinct from true then
    raise exception 'the call to a number you found comes first' using errcode='PT409',detail='posting_route_calls'; end if;
  if (select count(*) from private.posting_route_case_calls c where c.case_id=x.id)>=10 then
    raise exception 'too many calls' using errcode='PT429'; end if;
  insert into private.posting_route_case_calls(case_id,kind,caller_id,confirmed,source) values(x.id,p_kind,actor,p_confirmed,source_text);
  update private.posting_route_cases c set state='calling',version=c.version+1 where c.id=x.id;
  insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,'call_recorded',actor);
  return jsonb_build_object('case_id',x.id,'state','calling','version',x.version+1);
end;
$function$;
alter function internal.record_posting_route_call(uuid,integer,text,boolean,text) owner to postgres;
revoke all on function internal.record_posting_route_call(uuid,integer,text,boolean,text) from public, anon, authenticated, service_role;

-- The server chooses which approvals somebody else looks at again: the first ten,
-- then one in five, and never four in a row without one. The approval holds lock
-- 2703, so they are counted in the order in which they are given.
CREATE OR REPLACE FUNCTION internal.choose_posting_route_spot_check(p_permission uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if (select count(*) from private.posting_route_permissions r where r.route='shop_visit')<=10 or random()<0.2
    or not exists(select 1 from (select r.id from private.posting_route_permissions r where r.route='shop_visit' and r.id<>p_permission
        order by r.granted_at desc,r.id desc limit 3) last
      join private.posting_route_permission_events e on e.permission_id=last.id and e.event='spot_chosen') then
    insert into private.posting_route_permission_events(permission_id,event) values(p_permission,'spot_chosen'); end if;
end;
$function$;
alter function internal.choose_posting_route_spot_check(uuid) owner to postgres;
revoke all on function internal.choose_posting_route_spot_check(uuid) from public, anon, authenticated, service_role;

-- 3. The approval, also of a renewal, in one transaction, from what was written down before the
-- visit. The guards of the two tables check the staff, the phone number, the
-- second sign-in step, bans, blocks and a second account of the same person.
CREATE OR REPLACE FUNCTION internal.approve_posting_route_visit(p_case uuid, p_version integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:configure'); x private.posting_route_cases; before private.posting_route_permissions; permission uuid; given timestamptz; ends timestamptz;
begin
  if p_version is null then raise exception 'the version is required' using errcode='22023'; end if;
  x:=internal.lock_posting_route_case(p_case,p_version);
  actor:=internal.staff_actor('posting_route:configure');
  perform internal.assert_posting_route_visit_open(x.renewal_of is not null);
  perform internal.join_posting_route_case(x.id,x.owner_id,actor,'oversight');
  if x.state<>'calling' or x.identity_hmac is null or x.confirmed_name is null then
    raise exception 'this shop visit changed' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  -- The person, then the phone number, as everywhere: what a ban or a release
  -- changes now is seen by the guards below.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(x.identity_hmac,2701));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone-release:'||(x.details->>'phone'),2702));
  -- Everybody who ever did something, replaced visitors too, on one side only,
  -- and nobody whom an earlier visit excludes.
  if exists(select 1 from private.posting_route_case_people p where p.case_id=x.id and internal.posting_route_took_part(x.owner_id,p.staff_id,p.side)) or exists(select 1 from private.posting_route_case_people g join private.posting_route_case_people o on o.case_id=g.case_id and o.side='oversight'
      where g.case_id=x.id and g.side='gathering' and internal.posting_route_related(g.staff_id,o.staff_id)) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  if (select c.confirmed from private.posting_route_case_calls c where c.case_id=x.id and c.kind='number' order by c.called_at desc,c.id desc limit 1) is distinct from true
    or (select c.confirmed from private.posting_route_case_calls c where c.case_id=x.id and c.kind='video' order by c.called_at desc,c.id desc limit 1) is distinct from true
    or (select max(c.called_at) from private.posting_route_case_calls c where c.case_id=x.id and c.kind='video')
      <=(select max(c.called_at) from private.posting_route_case_calls c where c.case_id=x.id and c.kind='number') then
    raise exception 'both calls must be confirmed' using errcode='PT409',detail='posting_route_calls'; end if;
  if (select count(*) from private.posting_route_case_photos p join private.evidence_artifacts a on a.id=p.artifact_id
      where p.case_id=x.id and p.case_version<=x.version and a.state='clean' and a.content_sha256=p.content_digest)<3
    or not exists(select 1 from private.posting_route_case_photos p join private.evidence_artifacts a on a.id=p.artifact_id
      where p.case_id=x.id and p.owner_shown and a.state='clean' and a.content_sha256=p.content_digest) then
    raise exception 'three photographs, one with the owner, are required' using errcode='PT409',detail='posting_route_photos'; end if;
  -- A renewal: the same person as before, or it is a new owner and a new visit.
  if x.renewal_of is not null then
    select r.* into before from private.posting_route_cases c join private.posting_route_permissions r on r.id=c.permission_id
      where c.id=x.renewal_of for update of r;
    if before.id is null or before.owner_id<>x.owner_id or before.stopped_at is not null
      or before.ended_at is not null or before.expires_at<=clock_timestamp() then
      raise exception 'this approval is not running' using errcode='PT409',detail='posting_route_stop_changed'; end if;
    if not exists(select 1 from private.posting_route_identities i where i.permission_id=before.id and i.corrected_at is null and i.identity_hmac=x.identity_hmac) then
      raise exception 'this is not the person approved before' using errcode='PT409',detail='posting_route_other_person'; end if;
  end if;
  if exists(select 1 from private.posting_route_permissions r join private.posting_route_permission_events e on e.permission_id=r.id and e.event='spot_chosen'
      where r.owner_id=x.owner_id and not exists(select 1 from private.posting_route_permission_events d where d.permission_id=r.id and d.event in('spot_passed','spot_failed'))) then
    raise exception 'the second look at the earlier approval comes first' using errcode='PT409',detail='posting_route_second_look'; end if;
  -- A look that went wrong after the approval had ended stopped nothing: somebody
  -- else than who gave that approval decides now.
  if exists(select 1 from (select r.id,r.approved_by from private.posting_route_permissions r where r.owner_id=x.owner_id and r.route='shop_visit'
        order by r.granted_at desc,r.id desc limit 1) latest
      join private.posting_route_permission_events e on e.permission_id=latest.id and e.event='spot_failed'
      where not exists(select 1 from private.posting_route_stops s where s.permission_id=latest.id) and internal.posting_route_related(latest.approved_by,actor)) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  if exists(select 1 from private.posting_route_permissions r where r.owner_id=x.owner_id and ((r.ended_at is null and r.id is distinct from before.id)
      or exists(select 1 from private.posting_route_stops s where s.permission_id=r.id and s.restored_at is null)))
    or not exists(select 1 from private.verification_localities l where l.owner_id=x.owner_id and l.city_id=x.details->>'city_id')
    or not internal.posting_route_account_clear(x.owner_id) then
    raise exception 'this approval cannot be given' using errcode='PT409',detail='posting_route_not_clear'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('posting-route-spot-check',2703));
  given:=clock_timestamp(); ends:=given+interval '12 months';
  if before.id is not null then perform internal.end_posting_route(x.owner_id,'A new visit renewed this approval.'); end if;
  begin
    insert into private.posting_route_permissions(owner_id,route,approved_name,phone,city_id,address_text,gathered_by,approved_by,granted_at,expires_at)
      values(x.owner_id,'shop_visit',x.details->>'name',x.details->>'phone',x.details->>'city_id',x.details->>'address',x.visitor_id,actor,given,ends)
      returning id into permission;
  exception when unique_violation then
    -- One running approval for one address in a town.
    raise exception 'another approved shop has this address' using errcode='PT409',detail='posting_route_same_address';
  end;
  insert into private.posting_route_identities(permission_id,owner_id,identity_hmac,confirmed_name) values(permission,x.owner_id,x.identity_hmac,x.confirmed_name);
  insert into private.posting_route_permission_events(permission_id,event,actor_id) values(permission,case when before.id is null then 'granted' else 'renewed' end,actor);
  -- A renewal for the same person and the same shop: what was approved before stays
  -- approved.
  -- With another name, address, town, kind of premises or phone number the posts
  -- leave the site until they are reviewed again.
  if before.id is not null then
    update private.frontend_post_approval_snapshots s set basis=permission from private.posts p
      where p.id=s.post_id and p.owner_id=x.owner_id and s.basis=before.id
        and exists(select 1 from private.posting_route_permissions r join private.posting_route_cases c on c.id=x.renewal_of
          where r.id=permission and (r.approved_name,r.address_key,r.city_id,r.phone)=(before.approved_name,before.address_key,before.city_id,before.phone)
            and c.details->>'premises'=x.details->>'premises'); end if;
  -- Nothing else of the account stays on the site, also not from before a first approval.
  perform internal.pause_posting_route_posts(x.owner_id);
  perform internal.choose_posting_route_spot_check(permission);
  perform internal.end_posting_route_case(x.id,'approved','approved',actor);
  -- The person stands with the approval from now on, and only there: what is
  -- corrected there must not come back from here.
  update private.posting_route_cases c set permission_id=permission,identity_hmac=null,confirmed_name=null where c.id=x.id;
  perform internal.staff_actor('posting_route:configure');
  return jsonb_build_object('case_id',x.id,'state','approved','permission_id',permission,'expires_at',ends);
end;
$function$;
alter function internal.approve_posting_route_visit(uuid,integer) owner to postgres;
revoke all on function internal.approve_posting_route_visit(uuid,integer) from public, anon, authenticated, service_role;

-- 4. A renewal: another visit, by somebody who never took part before, while the
-- approval still runs. Also after a change of phone number or address.
CREATE OR REPLACE FUNCTION internal.invite_posting_route_renewal(p_permission uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:configure'); r private.posting_route_permissions; subject uuid; last_visit uuid; visit uuid;
begin
  select x.owner_id into subject from private.posting_route_permissions x where x.id=p_permission;
  if subject is null then raise exception 'approval unavailable' using errcode='PT409',detail='posting_route_stop_changed'; end if;
  perform internal.lock_evidence_subject(subject);
  actor:=internal.staff_actor('posting_route:configure');
  perform internal.assert_posting_route_visit_open(true);
  perform internal.assert_posting_route_staff(actor,subject,'posting_route:configure');
  select x.* into r from private.posting_route_permissions x where x.id=p_permission for update;
  select c.id into last_visit from private.posting_route_cases c where c.permission_id=p_permission order by c.ended_at desc,c.id desc limit 1;
  if r.id is null or r.route<>'shop_visit' or r.ended_at is not null or r.stopped_at is not null or r.expires_at<=clock_timestamp()+interval '7 days' or last_visit is null then
    raise exception 'this approval is not running' using errcode='PT409',detail='posting_route_stop_changed'; end if;
  if exists(select 1 from private.posting_route_cases c where c.owner_id=subject and c.ended_at is null) then
    raise exception 'a shop visit is already open' using errcode='PT409',detail='posting_route_visit_open'; end if;
  perform internal.record_posting_route_id_holds(subject);
  if internal.posting_route_held(r.id) or not exists(select 1 from private.current_account_access a where a.id=subject)
    or internal.current_verified_identity(subject) is not null
    or not exists(select 1 from auth.mfa_factors f where f.user_id=subject and f.factor_type='totp' and f.status='verified')
    or not exists(select 1 from private.verification_phone_proofs p where p.owner_id=subject and p.revoked_at is null
      and not internal.phone_number_banned(p.phone))
    or not exists(select 1 from private.verification_localities l join private.visit_cities v on v.city_id=l.city_id where l.owner_id=subject) then
    raise exception 'this account is not ready for a shop visit' using errcode='PT409',detail='posting_route_not_ready'; end if;
  insert into private.evidence_cases(subject_id,kind) values(subject,'posting_route') returning id into visit;
  -- It can be finished only while the approval runs, so it ends with it.
  insert into private.posting_route_cases(id,owner_id,invited_by,renewal_of,expires_at)
    values(visit,subject,actor,last_visit,least(statement_timestamp()+interval '30 days',r.expires_at));
  perform internal.join_posting_route_case(visit,subject,actor,'oversight');
  insert into private.posting_route_case_events(case_id,event,actor_id) values(visit,'invited',actor);
  return jsonb_build_object('case_id',visit,'state','invited','version',1);
end;
$function$;
alter function internal.invite_posting_route_renewal(uuid) owner to postgres;
revoke all on function internal.invite_posting_route_renewal(uuid) from public, anon, authenticated, service_role;

-- 5. An administrator lets a shop change its phone number once, within a day.
-- From the change until the renewal visit the approval allows nothing: it holds
-- the old number.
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
revoke all on function internal.open_posting_route_phone_change(uuid,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.posting_route_phone_change_open(p_owner uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  return (select r.id from private.posting_route_permissions r join lateral (select e.event,e.created_at from private.posting_route_permission_events e
      where e.permission_id=r.id and e.event in('phone_opened','phone_changed') order by e.created_at desc,e.id desc limit 1) last on true
    where r.owner_id=p_owner and r.ended_at is null and r.stopped_at is null and r.expires_at>clock_timestamp()
      and not internal.posting_route_held(r.id) and last.event='phone_opened'
      and not internal.posting_route_details_held(p_owner)
      and last.created_at>clock_timestamp()-interval '24 hours');
end;
$function$;
alter function internal.posting_route_phone_change_open(uuid) owner to postgres;
revoke all on function internal.posting_route_phone_change_open(uuid) from public, anon, authenticated, service_role;

-- 6. Somebody who neither visited nor approved looks at a chosen approval again.
-- What is not as reported stops it at once.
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
revoke all on function internal.record_posting_route_spot_check(uuid,boolean,text) from public, anon, authenticated, service_role;

-- 7. An administrator ends an approval for good: the shop closed, moved away or
-- has another owner, who is then visited as anybody else.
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
revoke all on function internal.end_posting_route_approval(uuid,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.capture_frontend_post_approval()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare snapshot private.frontend_post_approval_snapshots;digest text;structural text;kind text;owner uuid;
begin
  if new.decision='approve' and exists(select 1 from private.posts p where p.id=new.post_id and p.status='live' and p.edit_of is null) then
    select * into snapshot from private.frontend_post_approval_snapshots where post_id=new.post_id;
    digest:=internal.frontend_post_approval_digest(new.post_id);structural:=internal.frontend_post_structural_digest(new.post_id);
    select p.kind,p.owner_id into kind,owner from private.posts p where p.id=new.post_id;
    if snapshot.post_id is not null and snapshot.digest<>digest and new.edit_id is null then
      insert into private.frontend_offline_post_reviews(log_id,post_id,price_only,decided_at)
        values(new.id,new.post_id,kind='listing' and snapshot.structural_digest is not null and snapshot.structural_digest=structural,new.decided_at);
    end if;
    insert into private.frontend_post_approval_snapshots(post_id,digest,structural_digest,approved_at,basis) values(new.post_id,digest,structural,new.decided_at,internal.posting_basis(owner))
      on conflict(post_id) do update set digest=excluded.digest,structural_digest=excluded.structural_digest,approved_at=excluded.approved_at,basis=excluded.basis;
  end if;return new;
end$function$;
alter function internal.capture_frontend_post_approval() owner to postgres;
revoke all on function internal.capture_frontend_post_approval() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.execute_my_frontend_post_action(p_request uuid, p_post uuid, p_expected_revision integer, p_action text, p_kind text, p_area text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor();post private.posts;prior private.frontend_post_action_receipts;
  result jsonb;submitted jsonb;funded_until timestamptz;current_digest text;unchanged boolean:=false;
begin
  if p_request is null or p_post is null or p_action is null or p_action not in('delete','resubmit','deactivate','mark_sold','reactivate')
    or p_kind is null or p_kind not in('listing','business','event') or p_area is null or p_area not in('market','business','tourism_events') then
    raise exception 'bounded owner action required' using errcode='22023';end if;
  perform internal.assert_post_revision(p_expected_revision);
  perform internal.lock_verification_subject(actor);
  if p_action in('reactivate','resubmit') and exists(select 1 from private.frontend_content_holds h join private.posts p on p.id=h.post_id where p.id=p_post and p.owner_id=actor and h.released_at is null) then raise exception 'staff visibility hold requires independent release' using errcode='PT423',detail='staff_visibility_hold';end if;
  select * into prior from private.frontend_post_action_receipts where owner_id=actor and request_id=p_request;
  if found then
    if (prior.post_id,prior.expected_revision,prior.action,prior.kind,prior.area) is distinct from (p_post,p_expected_revision,p_action,p_kind,p_area) then
      raise exception 'action receipt changed' using errcode='PT409';end if;
    perform internal.price_draft_actor();return prior.result;
  end if;
  select * into post from private.posts p where p.id=p_post and p.owner_id=actor for update;
  if not found or post.edit_of is not null or post.kind<>p_kind or post.area<>p_area then raise exception 'owned post unavailable' using errcode='42501';end if;
  if post.revision<>p_expected_revision then raise exception 'post changed; reload before continuing' using errcode='PT409';end if;
  if p_action='delete' then
    if exists(select 1 from private.legal_holds h where h.subject_id=actor and h.released_at is null) then raise exception 'post is held for review' using errcode='PT409';end if;
    perform internal.delete_post(post.id,post.revision);
    result:=jsonb_build_object('id',post.id,'status','deleted','success',true);
  elsif p_action in('deactivate','mark_sold') then
    result:=internal.set_post_state(post.id,post.revision,case p_action when 'deactivate' then 'pause' else 'sold' end)||jsonb_build_object('success',true);
  else
    if post.status not in('draft','rejected','paused','expired','sold') and not(post.status='live' and post.visible_until<=clock_timestamp()) then
      raise exception 'this post cannot be resubmitted now' using errcode='PT409';end if;
    if p_action='reactivate' then
      current_digest:=internal.frontend_post_approval_digest(post.id);
      unchanged:=post.status not in('draft','rejected') and exists(select 1 from private.frontend_post_approval_snapshots s where s.post_id=post.id and s.digest=current_digest
          -- and the account still posts on what it posted on then
          and s.basis is not distinct from internal.posting_basis(actor));
    end if;
    if post.status in('expired','sold','live') then
      update private.posts set status='paused',revision=revision+1 where id=post.id returning * into post;
    end if;
    submitted:=internal.submit_post(post.id,post.revision);
    if p_action='reactivate' and unchanged then
      if internal.frontend_post_approval_digest(post.id) is distinct from current_digest then raise exception 'approved content changed' using errcode='PT409';end if;
      select f.funded_until into funded_until from internal.post_funding(post.id) f;
      if funded_until is null or funded_until<=clock_timestamp() then raise exception 'current posting funding required' using errcode='PT402';end if;
      update private.posts set status='live',status_reason=null,revision=revision+1,visible_until=funded_until,
        published_at=coalesce(published_at,statement_timestamp()) where id=post.id returning * into post;
      perform internal.write_post_projection(post.id);
      perform internal.assert_post_contacts_ready(post.id,false);
      perform internal.assert_posting_verification_ready(post.id,false);
      result:=jsonb_build_object('id',post.id,'status','live','revision',post.revision,'success',true);
    else result:=submitted||jsonb_build_object('success',true);end if;
  end if;
  perform internal.price_draft_actor();
  insert into private.frontend_post_action_receipts(owner_id,request_id,post_id,expected_revision,action,kind,area,result)
    values(actor,p_request,p_post,p_expected_revision,p_action,p_kind,p_area,result);
  return result;
end$function$;
alter function internal.execute_my_frontend_post_action(uuid,uuid,integer,text,text,text) owner to postgres;
revoke all on function internal.execute_my_frontend_post_action(uuid,uuid,integer,text,text,text) from public, anon, authenticated, service_role;
grant execute on function internal.execute_my_frontend_post_action(uuid,uuid,integer,text,text,text) to authenticated;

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
revoke all on function internal.lift_frontend_content_hold(uuid,uuid,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.manage_plan_member(p_entitlement_id uuid, p_action text, p_email text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); ent private.entitlements; pkg private.slot_packages; target uuid;
  r record; moved integer:=0;
begin
  if p_action not in ('add','remove','accept','decline','leave')
      or (p_action in ('add','remove') and length(btrim(coalesce(p_email,''))) not between 3 and 254) then
    raise exception 'invalid member command' using errcode='22023'; end if;
  -- A posting route approval of this account is decided under the same lock.
  if p_action='accept' then perform internal.lock_evidence_subject(actor); end if;
  if p_action in ('accept','decline','leave') then
    -- B4: the invited account answers, or a member leaves; p_entitlement_id
    -- names the package (api.get_my_package_options).
    select k.* into pkg from private.slot_packages k where k.id=p_entitlement_id;
    target:=actor;
  else
    select * into ent from private.entitlements e where e.id=p_entitlement_id and e.owner_id=actor for update;
    select k.* into pkg from private.slot_packages k where k.id=ent.package_id;
  end if;
  if pkg.id is not null then
    -- B4: a Multi-listing package's team, one kind of member. The owner of the
    -- running package invites an account by its email (the member's own ID
    -- review is checked when they post); it joins only when it accepts. At
    -- most 10 members and invitations. A member sits on every grant of the
    -- package that has not ended (a later grant copies the team when it is
    -- issued), so every check that reads the team by grant sees it.
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('slot-package:'||pkg.owner_id::text, 707));
    if not exists(select 1 from internal.slot_package_now(pkg.owner_id) n where n.package_id=pkg.id)
      or (p_action in ('add','remove') and internal.current_verified_identity(actor) is null) then
      raise exception 'package team unavailable' using errcode='42501'; end if;
    if p_action='add' then
      select u.id into target from auth.users u where lower(u.email)=lower(btrim(p_email))
        and u.email_confirmed_at is not null and not u.is_anonymous and u.id<>actor
        and exists(select 1 from private.current_account_access a where a.id=u.id);
      if target is null then
        raise exception 'no account can join with this email' using errcode='22023', detail='package_member_unavailable'; end if;
      if not exists(select 1 from private.entitlement_members m join private.entitlements e on e.id=m.entitlement_id
          where e.package_id=pkg.id and m.member_id=target) then
        if not exists(select 1 from private.package_team_invites i where i.package_id=pkg.id and i.member_id=target)
          and (select count(distinct m.member_id) from private.entitlement_members m
            join private.entitlements e on e.id=m.entitlement_id where e.package_id=pkg.id)
          + (select count(*) from private.package_team_invites i where i.package_id=pkg.id)>=10 then
          raise exception 'a package team has at most 10 members' using errcode='PT409', detail='package_team_full'; end if;
        insert into private.package_team_invites(package_id,member_id) values(pkg.id,target) on conflict do nothing;
        if found then
          insert into private.outbox_events(kind,subject_id,owner_id,dedupe_key)
            values('package_team_invite',pkg.id,target,'package_team_invite:'||pkg.id||':'||target||':'
              ||floor(extract(epoch from statement_timestamp()))::bigint)
            on conflict (dedupe_key) do nothing;
        end if;
      end if;
    elsif p_action in ('accept','decline') then
      delete from private.package_team_invites i where i.package_id=pkg.id and i.member_id=actor;
      if not found then
        raise exception 'no invitation to this package team is waiting' using errcode='PT409',
          detail='package_invite_unavailable'; end if;
      if p_action='accept' then
        -- An account with a posting route approval has its own slots only.
        if internal.slot_approval_ends(actor) is not null then
          raise exception 'this account cannot join a package team' using errcode='PT409',
            detail='package_team_not_available'; end if;
        insert into private.entitlement_members(entitlement_id,member_id,added_by)
          select e.id,actor,pkg.owner_id from private.entitlements e
          where e.package_id=pkg.id and e.status='active' and e.ends_at>statement_timestamp()
          on conflict do nothing;
      end if;
    else
      if p_action='remove' then
        -- An invitation not answered yet is withdrawn.
        delete from private.package_team_invites i using auth.users u
          where i.package_id=pkg.id and u.id=i.member_id and lower(u.email)=lower(btrim(p_email));
        if found then
          perform internal.price_draft_actor();
          return jsonb_build_object('success',true,'posts_moved',0);
        end if;
        select m.member_id into target from private.entitlement_members m
          join private.entitlements e on e.id=m.entitlement_id join auth.users u on u.id=m.member_id
          where e.package_id=pkg.id and lower(u.email)=lower(btrim(p_email)) limit 1;
      end if;
      if target is null or not exists(select 1 from private.entitlement_members m
          join private.entitlements e on e.id=m.entitlement_id where e.package_id=pkg.id and m.member_id=target) then
        raise exception 'not a member of this package' using errcode='22023', detail='package_member_unavailable'; end if;
      -- The posts the member holds in the package move to the owner and stay
      -- in the same place (decision 2), with their waiting edits, their
      -- enquiries (292) and files (without their upload fingerprint: the
      -- owner may hold the same file); a post under a staff hold stays with
      -- the member and ends with its funding. 293: a file the member also
      -- uses in a post that stays with them stays theirs (each post keeps
      -- showing it); deleting it later removes it from both posts.
      perform pg_catalog.set_config('vm.post_owner_move', target::text||':'||pkg.owner_id::text, true);
      for r in
        select p.id from private.posts p
        where p.owner_id=target and p.edit_of is null
          and exists(select 1 from private.post_activations a join private.entitlements e on e.id=a.entitlement_id
            where a.post_id=p.id and a.released_at is null and e.package_id=pkg.id)
          and not exists(select 1 from private.frontend_content_holds h where h.post_id=p.id and h.released_at is null)
        order by p.id for update of p
      loop
        update private.posts set owner_id=pkg.owner_id where edit_of=r.id and owner_id=target;
        update private.posts set owner_id=pkg.owner_id where id=r.id;
        update private.post_activations set owner_id=pkg.owner_id where post_id=r.id and released_at is null;
        -- (An enquiry the package owner sent about this post stays: an
        -- enquiry is never addressed to its sender.)
        update private.enquiries set owner_id=pkg.owner_id
          where post_id=r.id and owner_id=target and sender_account_id is distinct from pkg.owner_id;
        update private.media_objects m set owner_id=pkg.owner_id, upload_digest=null
          where m.owner_id=target and m.id in (select x.object_id from private.post_media x join private.posts q on q.id=x.post_id
              where q.id=r.id or q.edit_of=r.id
            union select x.object_id from private.post_presentation_media x join private.posts q on q.id=x.post_id
              where q.id=r.id or q.edit_of=r.id)
            and not exists(select 1 from private.post_media y join private.posts z on z.id=y.post_id
              where y.object_id=m.id and z.owner_id=target)
            and not exists(select 1 from private.post_presentation_media y join private.posts z on z.id=y.post_id
              where y.object_id=m.id and z.owner_id=target);
        moved:=moved+1;
      end loop;
      perform pg_catalog.set_config('vm.post_owner_move', '', true);
      delete from private.entitlement_members m using private.entitlements e
        where e.id=m.entitlement_id and e.package_id=pkg.id and m.member_id=target;
    end if;
    perform internal.price_draft_actor();
    return jsonb_build_object('success',true,'posts_moved',moved);
  end if;
  if ent.id is null or ent.slot_capacity<2 or ent.source<>'retail_paid' or ent.status<>'active' or ent.ends_at<=clock_timestamp()
    or internal.current_verified_identity(actor) is null then raise exception 'shared plan unavailable' using errcode='42501'; end if;
  if p_action='remove' then
    -- B4: an administrator is removed by the email on the plan, whatever their
    -- ID review now says.
    select m.member_id into target from private.entitlement_members m join auth.users u on u.id=m.member_id
      where m.entitlement_id=ent.id and lower(u.email)=lower(btrim(p_email));
    if target is null then raise exception 'verified member unavailable' using errcode='22023'; end if;
    delete from private.entitlement_members where entitlement_id=ent.id and member_id=target;
  else
    select u.id into target from auth.users u where lower(u.email)=lower(btrim(p_email))
      and u.email_confirmed_at is not null and u.id<>actor
      and exists(select 1 from private.current_account_access a where a.id=u.id)
      and internal.current_verified_identity(u.id) is not null;
    if target is null then raise exception 'verified member unavailable' using errcode='22023'; end if;
    if not exists(select 1 from private.entitlement_members where entitlement_id=ent.id and member_id=target)
      and exists(select 1 from private.entitlement_members where entitlement_id=ent.id) then
      raise exception 'shared plan member limit reached' using errcode='PT409'; end if;
    insert into private.entitlement_members(entitlement_id,member_id,added_by) values(ent.id,target,actor) on conflict do nothing;
  end if;
  perform internal.price_draft_actor();
  return jsonb_build_object('success',true);
end;
$function$;
alter function internal.manage_plan_member(uuid,text,text) owner to postgres;
revoke all on function internal.manage_plan_member(uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function internal.manage_plan_member(uuid,text,text) to authenticated;

CREATE OR REPLACE FUNCTION internal.give_free_credit(p_email text, p_posts integer, p_days integer, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  actor uuid := internal.staff_actor('free_credit:give');
  v_member uuid;
  v_ends timestamptz;
  v_id uuid;
begin
  if p_posts is null or p_posts not between 1 and 6 then
    raise exception 'free credits: choose 1 to 6 posts' using errcode='22023', detail='free_credit_posts_invalid';
  end if;
  if p_days is null or p_days not between 1 and 30 then
    raise exception 'free credits: choose 1 to 30 days' using errcode='22023', detail='free_credit_days_invalid';
  end if;
  if not coalesce(internal.plain_text_valid(p_reason, 5, 200, false), false) then
    raise exception 'free credits: a reason of 5 to 200 characters is required' using errcode='22023',
      detail='free_credit_reason_required';
  end if;
  select u.id into v_member from auth.users u
    where lower(u.email)=lower(btrim(p_email)) and u.deleted_at is null and u.is_anonymous is false;
  if v_member is null or not exists(select 1 from private.current_account_access a where a.id=v_member) then
    raise exception 'free credits: no active member account has this email' using errcode='PT409',
      detail='free_credit_member_not_found';
  end if;
  -- The rule of staff money actions: the admin has a current accepted ID
  -- review of their own, and the member is not the admin's own account nor
  -- an account ever reviewed as the same person (house slots cover the
  -- admin's own posts).
  perform internal.assert_staff_payment_actor(actor, v_member);
  -- A posting route approval of this account is decided under the same lock.
  perform internal.lock_evidence_subject(v_member);
  if internal.current_verified_identity(v_member) is null then
    raise exception 'free credits: the member''s ID review must be accepted first' using errcode='PT409',
      detail='free_credit_identity_required';
  end if;
  -- One running gift per member (extend it instead): concurrent gifts to the
  -- same member wait for each other.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('free-credit:'||v_member::text, 707));
  actor := internal.staff_actor('free_credit:give'); -- authority after the wait
  if exists(select 1 from private.entitlements e where e.owner_id=v_member and e.source='free_credit'
      and e.status='active' and e.ends_at>statement_timestamp()) then
    raise exception 'free credits: this member already has a running gift; extend it instead' using errcode='PT409',
      detail='free_credit_active';
  end if;
  v_ends := statement_timestamp()+make_interval(days=>p_days);
  insert into private.entitlements(owner_id, source, area, granted_by, slot_capacity, activations_per_period,
      activation_period_days, max_photos, max_videos, starts_at, ends_at, addon_capabilities)
    values(v_member, 'free_credit', null, actor, p_posts, 4*p_posts, 30, 10, 1, statement_timestamp(), v_ends, '{}')
    returning id into v_id;
  insert into private.free_credit_events(entitlement_id, action, actor_id, posts, days, ends_at, reason)
    values(v_id, 'given', actor, p_posts, p_days, v_ends, p_reason);
  return jsonb_build_object('id', v_id, 'posts', p_posts, 'ends_at', v_ends);
end;
$function$;
alter function internal.give_free_credit(text,integer,integer,text) owner to postgres;
revoke all on function internal.give_free_credit(text,integer,integer,text) from public, anon, authenticated, service_role;
grant execute on function internal.give_free_credit(text,integer,integer,text) to authenticated;

CREATE OR REPLACE FUNCTION internal.create_verification_phone_challenge(p_owner uuid, p_phone text, p_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare challenge private.verification_phone_challenges; held private.verification_phone_proofs;
  today date := (statement_timestamp() at time zone 'Africa/Johannesburg')::date;
  day_limit integer; sent_today integer;
begin
  perform internal.lock_verification_subject(p_owner);
  if not exists(select 1 from private.current_account_access a where a.id=p_owner) then
    raise exception 'active subject required' using errcode='42501'; end if;
  if p_phone is null or p_phone !~ '^\+27[0-9]{9}$' or p_hash is null or length(p_hash) not between 16 and 512 then
    raise exception 'valid phone challenge required' using errcode='22023'; end if;
  -- Refuse, before any SMS is paid for, what finalization would refuse or
  -- would not need. Finalization keeps its checks and stays the authority.
  select * into held from private.verification_phone_proofs f where f.owner_id=p_owner and f.revoked_at is null;
  if held.phone=p_phone then
    raise exception 'phone number already verified' using errcode='PT409', detail='phone_already_verified'; end if;
  if held.id is not null and held.contact_changed_at+interval '15 days'>clock_timestamp() then
    raise exception 'contact change not eligible' using errcode='PT409', detail='phone_change_cooldown',
      hint=to_char((held.contact_changed_at+interval '15 days') at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'); end if;
  if held.id is not null and internal.current_verified_identity(p_owner) is null and internal.posting_route_phone_change_open(p_owner) is null then
    raise exception 'contact change not eligible' using errcode='PT409', detail='phone_change_identity_required'; end if;
  -- A released number stays blocked for the banned person's own accounts.
  if internal.phone_number_banned_for(p_owner, p_phone) then
    raise exception 'phone number unavailable' using errcode='PT409', detail='phone_banned'; end if;
  if exists(select 1 from private.verification_phone_proofs f
      where f.phone=p_phone and f.revoked_at is null and f.owner_id<>p_owner) then
    raise exception 'phone number in use' using errcode='PT409', detail='phone_in_use'; end if;
  -- Site-wide daily limit on codes sent (South African day), counted after
  -- every refusal above. The UPDATE locks the day's row, so concurrent
  -- requests count one at a time and the count never passes the limit. Over
  -- it nothing is stored and no SMS is sent.
  day_limit := internal.sms_daily_limit();
  insert into private.sms_code_days(day) values(today) on conflict (day) do nothing;
  update private.sms_code_days d set sent=d.sent+1 where d.day=today and d.sent<day_limit
    returning d.sent into sent_today;
  if sent_today is null then
    raise exception 'daily SMS code limit reached' using errcode='PT429', detail='sms_daily_limit'; end if;
  -- Staff cost alarms at 70% of the limit (warning) and at the limit
  -- (critical). A cost alarm needs its allowance row: without the row the
  -- fallback limit still holds and no alarm is raised.
  if exists(select 1 from private.cost_allowances a where a.metric='sms_codes_day') then
    perform internal.engagement_valve_alarms('sms_codes_day', day_limit, sent_today-1, sent_today);
  end if;
  -- New delivery invalidates older pending challenges for this subject.
  update private.verification_phone_challenges set expires_at=greatest(created_at+interval '1 microsecond',clock_timestamp())
    where owner_id=p_owner and verified_at is null and expires_at>clock_timestamp();
  insert into private.verification_phone_challenges(owner_id,phone,otp_hash) values(p_owner,p_phone,p_hash) returning * into challenge;
  return jsonb_build_object('challenge_id',challenge.id,'expires_at',challenge.expires_at);
end;
$function$;
alter function internal.create_verification_phone_challenge(uuid,text,text) owner to postgres;
revoke all on function internal.create_verification_phone_challenge(uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function internal.create_verification_phone_challenge(uuid,text,text) to service_role;

CREATE OR REPLACE FUNCTION internal.finalize_verification_phone(p_owner uuid, p_challenge uuid, p_expected_hash text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare challenge private.verification_phone_challenges; old_proof private.verification_phone_proofs; proof private.verification_phone_proofs; opened uuid;
begin
  perform internal.lock_verification_subject(p_owner);
  select * into challenge from private.verification_phone_challenges c where c.id=p_challenge and c.owner_id=p_owner for update;
  if not found or p_expected_hash is null or challenge.otp_hash<>p_expected_hash then
    raise exception 'challenge unavailable' using errcode='22023'; end if;
  if not exists(select 1 from private.current_account_access a where a.id=p_owner) then
    raise exception 'active subject required' using errcode='42501'; end if;
  select * into old_proof from private.verification_phone_proofs f where f.owner_id=p_owner and f.revoked_at is null for update;
  if challenge.verified_at is not null then
    if old_proof.challenge_id=challenge.id and old_proof.phone=challenge.phone then
      return jsonb_build_object('verified',true,'reused',true,'proof_id',old_proof.id); end if;
    raise exception 'proof was superseded' using errcode='PT409';
  end if;
  if challenge.expires_at<=clock_timestamp() or challenge.attempts not between 1 and 5 then
    raise exception 'challenge unavailable' using errcode='22023'; end if;
  -- One change that an administrator opened for a shop approved after a visit.
  if old_proof.phone<>challenge.phone and internal.current_verified_identity(p_owner) is null then
    opened:=internal.posting_route_phone_change_open(p_owner); end if;
  if old_proof.id is not null and old_proof.phone<>challenge.phone and
    (old_proof.contact_changed_at+interval '15 days'>clock_timestamp() or (internal.current_verified_identity(p_owner) is null and opened is null)) then
    raise exception 'contact change not eligible' using errcode='PT409'; end if;
  -- A number banned after its code was sent is still refused here, and a
  -- released number stays blocked for the banned person's own accounts.
  if internal.phone_number_banned_for(p_owner, challenge.phone) then
    raise exception 'phone number unavailable' using errcode='PT409', detail='phone_banned'; end if;
  update private.verification_phone_proofs set revoked_at=clock_timestamp() where id=old_proof.id;
  insert into private.verification_phone_proofs(owner_id,challenge_id,phone,contact_changed_at)
    values(p_owner,challenge.id,challenge.phone,case when old_proof.phone=challenge.phone then old_proof.contact_changed_at else clock_timestamp() end) returning * into proof;
  update private.verification_phone_challenges set verified_at=proof.verified_at where id=challenge.id;
  if opened is not null then insert into private.posting_route_permission_events(permission_id,event) values(opened,'phone_changed');
    perform internal.pause_posting_route_posts(p_owner); end if;
  insert into private.outbox_events(kind,subject_id,owner_id,dedupe_key)
    values('verification_phone_confirmed',proof.id,p_owner,'verification_phone_confirmed:'||proof.id);
  return jsonb_build_object('verified',true,'reused',false,'proof_id',proof.id);
end;
$function$;
alter function internal.finalize_verification_phone(uuid,uuid,text) owner to postgres;
revoke all on function internal.finalize_verification_phone(uuid,uuid,text) from public, anon, authenticated, service_role;
grant execute on function internal.finalize_verification_phone(uuid,uuid,text) to service_role;

CREATE OR REPLACE FUNCTION internal.confirm_verification_locality(p_province text, p_city text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); prior private.verification_localities; next_change timestamptz;
begin
  perform internal.lock_verification_subject(actor);
  actor:=internal.price_draft_actor();
  if not exists(select 1 from private.cities c where c.id=p_city and c.province_id=p_province) then
    raise exception 'canonical city/province pair required' using errcode='22023'; end if;
  select l.* into prior from private.verification_localities l where l.owner_id=actor;
  if found then
    if (prior.province_id,prior.city_id) is not distinct from (p_province,p_city) then
      return jsonb_build_object('status','approved','assurance','self_declared','province_id',p_province,'city_id',p_city,'reused',true);
    end if;
    -- The place written down for a shop visit stays until that visit ended.
    if internal.posting_route_details_held(actor) then
      raise exception 'locality change not eligible' using errcode='PT409', detail='posting_route_visit_open'; end if;
    -- A member changes their place at most once every 15 days; each change
    -- is recorded (from and to) for audit.
    select max(c.changed_at)+interval '15 days' into next_change
      from private.verification_locality_changes c where c.owner_id=actor;
    if next_change>clock_timestamp() then
      raise exception 'locality change not eligible' using errcode='PT409', detail='location_change_cooldown',
        hint=to_char(next_change at time zone 'UTC','YYYY-MM-DD"T"HH24:MI:SS"Z"'); end if;
    insert into private.verification_locality_changes(owner_id,from_province_id,from_city_id,to_province_id,to_city_id)
      values(actor,prior.province_id,prior.city_id,p_province,p_city);
    update private.verification_localities set province_id=p_province,city_id=p_city,confirmed_at=clock_timestamp()
      where owner_id=actor;
    update private.profiles set revision=revision+1,updated_at=statement_timestamp() where account_id=actor;
    return jsonb_build_object('status','approved','assurance','self_declared','province_id',p_province,'city_id',p_city,'reused',false);
  end if;
  insert into private.verification_localities(owner_id,province_id,city_id) values(actor,p_province,p_city)
  on conflict(owner_id) do update set province_id=excluded.province_id,city_id=excluded.city_id,confirmed_at=clock_timestamp();
  update private.profiles set revision=revision+1,updated_at=statement_timestamp() where account_id=actor;
  return jsonb_build_object('status','approved','assurance','self_declared','province_id',p_province,'city_id',p_city);
end;
$function$;
alter function internal.confirm_verification_locality(text,text) owner to postgres;
revoke all on function internal.confirm_verification_locality(text,text) from public, anon, authenticated, service_role;
grant execute on function internal.confirm_verification_locality(text,text) to authenticated;

CREATE OR REPLACE FUNCTION internal.posting_route_retention_step(p_step text, p_owner uuid, p_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare done integer:=0; n integer;
begin
  -- One account's part of internal.retention_posting_routes, under its lock:
  -- whatever is true now decides, not what the list said.
  if p_step not in('ran_out','visit_ran_out') and p_owner is not null then
    -- A report being sent in right now holds these rows: that account waits.
    perform 1 from auth.users u where u.id=p_owner for update nowait;
    perform 1 from private.posts p where p.owner_id=p_owner order by p.id for update nowait;
    if internal.posting_route_kept(p_owner) then return 0; end if;
  end if;
  if p_step='ran_out' then
    if exists(select 1 from private.posting_route_permissions r where r.id=p_id and r.ended_at is null and r.expires_at<=statement_timestamp())
      and internal.end_posting_route(p_owner,'The approval ran out.') then
      perform internal.pause_posting_route_posts(p_owner); done:=1; end if;
  elsif p_step='visit_ran_out' then
    if exists(select 1 from private.posting_route_cases c where c.id=p_id and c.ended_at is null and c.expires_at<=statement_timestamp())
      and internal.end_posting_route_case(p_id,'expired','ran_out',null) then done:=1; end if;
  elsif p_step='visit_places' then
    update private.posting_route_case_photos p set latitude=null,longitude=null from private.posting_route_cases c
      where c.id=p.case_id and c.id=p_id and c.ended_at<=statement_timestamp()-case c.state when 'approved' then interval '90 days' else interval '30 days' end
        and (p.latitude is not null or p.longitude is not null);
    get diagnostics done=row_count;
  elsif p_step='visit_details' then
    if internal.clear_posting_route_case(p_id) then done:=1; end if;
  elsif p_step='visit_history' then
    delete from private.posting_route_cases c where c.id=p_id and c.cleared_at is not null and c.permission_id is null
      and c.ended_at<=statement_timestamp()-interval '12 months';
    get diagnostics done=row_count;
  elsif p_step='details' then
    update private.posting_route_permissions set approved_name=null,phone=null,sign_in_email=null,address_text=null,registration_number=null,
      details_cleared_at=clock_timestamp() where id=p_id and details_cleared_at is null;
    get diagnostics done=row_count;
    delete from private.posting_route_identities i where i.permission_id=p_id;
    perform internal.clear_posting_route_case(c.id) from private.posting_route_cases c where c.permission_id=p_id;
  elsif p_step='history' then
    if exists(select 1 from private.posting_route_stops s join private.posting_route_stop_holds x on x.stop_id=s.id
        join private.frontend_content_holds h on h.id=x.hold_id where s.permission_id=p_id and h.released_at is null) then return 0; end if;
    delete from private.posting_route_stop_holds x using private.posting_route_stops s where s.id=x.stop_id and s.permission_id=p_id;
    delete from private.posting_route_proposal_events e using private.posting_route_stops s
      where e.kind='restore' and e.target_id=s.id and s.permission_id=p_id;
    delete from private.posting_route_stops s where s.permission_id=p_id;
    delete from private.posting_route_permission_events e where e.permission_id=p_id;
    delete from private.posting_route_cases c where c.permission_id=p_id;
    delete from private.posting_route_permissions r where r.id=p_id;
    get diagnostics done=row_count;
  elsif p_step='checks' then
    if exists(select 1 from private.posting_route_permissions r where r.owner_id=p_owner)
      or exists(select 1 from private.posting_route_cases c where c.owner_id=p_owner and c.ended_at is null) then return 0; end if;
    delete from private.posting_route_id_holds h where h.owner_id=p_owner and h.held_at<=statement_timestamp()-interval '12 months';
    get diagnostics done=row_count;
    delete from private.posting_route_staff_answers a where a.owner_id=p_owner and a.answered_at<=statement_timestamp()-interval '12 months';
    get diagnostics n=row_count; done:=done+n;
  elsif p_step='blocks' then
    delete from private.posting_route_blocks b where (b.owner_id=p_owner or (p_owner is null and b.owner_id is null and b.id=p_id)) and b.retain_until<=statement_timestamp();
    get diagnostics done=row_count;
  elsif p_step='proposals' then
    delete from private.posting_route_proposal_events e where e.kind='block_release' and (e.owner_id=p_owner or (p_owner is null and e.owner_id is null and e.id=p_id))
      and e.created_at<=statement_timestamp()-interval '5 years';
    get diagnostics done=row_count;
  else raise exception 'unknown step' using errcode='22023'; end if;
  return done;
end;
$function$;
alter function internal.posting_route_retention_step(text,uuid,uuid) owner to postgres;
revoke all on function internal.posting_route_retention_step(text,uuid,uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.run_slot_renewals(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare n_moved integer := 0; n_reminders integer := 0; r record; post private.posts; next_grant private.entitlements;
  activation private.post_activations; used integer; n_package_moved integer := 0; n_documents integer := 0;
  waiting record; held_back integer; places integer; n_downsized integer := 0; n_skipped integer := 0;
  package_ends timestamptz; target record; moved boolean; n_paused integer := 0; seen uuid[]; failed uuid[];
  stuck jsonb; stuck_count integer; keep uuid[]; n_renewed integer := 0; n_package_reminders integer := 0;
begin
  if p_limit is null or p_limit not between 1 and 5000 then
    raise exception 'limit 1 to 5000' using errcode='22023';
  end if;
  -- Locks: the sweep never waits for a lock it takes. The owner's fence is
  -- tried, posts are skipped when another transaction holds them, and slots,
  -- a package's grants and row and search documents are taken without
  -- waiting; whatever is busy is left to the next run (every minute). So it
  -- cannot take part in a deadlock with api.activate_post (post, then slots,
  -- then the package), a payment or reversal, or the lifecycle job (post, then
  -- search document). It writes no post row (the lifecycle job brings a post's
  -- own end date up to its funding), so no post check can stop it; the one
  -- exception, putting a paused post's end date back (step 1b), changes each
  -- post on its own and skips one that fails or is busy.
  -- 1. Hand-over (housekeeping only: posts are funded through their slot at
  -- read time). A post whose period has ended moves to the slot's period that
  -- follows on from it without a break and covers now. Only posts that can
  -- move are picked (the next period may carry the post and has room), so
  -- posts that cannot move (an owner who lost access, for example) never
  -- crowd out the rest. Read from the renewals that have not ended
  -- (entitlements_renewals_current_idx, against the statement's time) and
  -- the posts still in an earlier period of their slot; the checks that call
  -- functions run only on those. Candidates are unlocked: take the owner's
  -- fence, then lock and recheck.
  for r in
    select w.activation_id, w.post_id, w.owner_id, w.next_id from (
      select a.id as activation_id, a.post_id, a.owner_id, n.id as next_id, n.ends_at as next_ends,
        n.slot_id as next_slot, n.slot_capacity as next_capacity, g.id as grant_id, g.ends_at as grant_ends
      from private.entitlements n
        join private.entitlements g on (g.id=n.slot_id or g.slot_id=n.slot_id) and g.id<>n.id
        join private.post_activations a on a.entitlement_id=g.id and a.released_at is null
      where n.slot_id is not null and n.status='active' and n.ends_at>statement_timestamp()
        and n.starts_at<=statement_timestamp() and a.post_id is not null and g.status='active'
        and g.ends_at<=statement_timestamp() and n.starts_at>g.starts_at
      offset 0
    ) w
    where w.next_ends<=internal.slot_chain_end(w.grant_id)
      and internal.entitlement_for_post_eligible(w.next_id, w.post_id, w.owner_id)
      and (select count(*) from private.post_activations o where o.released_at is null and o.id<>w.activation_id
        and o.entitlement_id in (select c.id from private.entitlements c
          where c.id=w.next_slot or c.slot_id=w.next_slot)) < w.next_capacity
    order by w.grant_ends, w.activation_id limit p_limit
  loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(r.owner_id::text,2408)) then continue; end if;
    select * into post from private.posts p where p.id=r.post_id for update skip locked;
    if not found then continue; end if;
    select * into activation from private.post_activations a where a.id=r.activation_id and a.released_at is null
      and a.post_id=post.id;
    if not found then continue; end if;
    select * into next_grant from private.entitlements e where e.id=r.next_id for update skip locked;
    -- Recheck under the locks: the next period still follows on, covers now,
    -- may carry this post and has room for it.
    continue when not found or next_grant.status<>'active' or next_grant.starts_at>clock_timestamp()
      or next_grant.ends_at<=clock_timestamp()
      or next_grant.ends_at>internal.slot_chain_end(activation.entitlement_id)
      or not internal.entitlement_for_post_eligible(next_grant.id, post.id, post.owner_id);
    select count(*) into used from private.post_activations a where a.released_at is null and a.id<>activation.id
      and a.entitlement_id in (select c.id from private.entitlements c
        where c.id=coalesce(next_grant.slot_id, next_grant.id) or c.slot_id=coalesce(next_grant.slot_id, next_grant.id));
    continue when used + 1 > next_grant.slot_capacity;
    update private.post_activations set released_at=clock_timestamp(), release_reason='entitlement_ended'
      where id=activation.id;
    insert into private.post_activations (post_id, entitlement_id, owner_id, activated_at, continued)
      values (post.id, next_grant.id, post.owner_id, clock_timestamp(), true);
    n_moved := n_moved + 1;
  end loop;
  -- 1b. Multi-listing packages (20261114154823, E3). Housekeeping only: a
  -- package takes the post of its owner's ended Individual slot at read time
  -- (internal.slot_chain_end). Read from the packages that have not reached
  -- their end (entitlements_package_ends_idx; refunded ones too) whose owner
  -- still holds a post in a paid Individual slot that has ended, however long
  -- ago, or ends in the next 2 minutes (post_activations_owner_held_idx); the
  -- most recent slot end first, at most p_limit packages a run. For each: the
  -- search documents (internal.refresh_package_documents: those of the posts
  -- it takes, or will take in the next 2 minutes, end with it; those of posts
  -- no package takes go back to their own dates) and the paused posts no
  -- package takes (internal.slot_package_release_paused, 20261119151152: their
  -- own end dates go back too); then, while it runs, the posts it takes move
  -- in, in the order they take its free places: the old activation released
  -- as entitlement_ended, the new one continued (not a post going live) and
  -- the search document moved to the package's end. A post that cannot move
  -- now keeps its place in the order (it stays funded at read time), so no
  -- post behind it moves into a place it needs. Each post moves in its own
  -- subtransaction: one that fails, or that another transaction holds, is
  -- counted (package_skipped), recorded in private.slot_package_move_failures
  -- (20261119151152) and left to the next run, and the others go on. A
  -- recorded failure goes when the post moves or no longer waits.
  for r in
    select k.package_id, k.owner_id from (
      select distinct e.package_id, e.owner_id from private.entitlements e
      where e.package_id is not null and e.ends_at > statement_timestamp()
    ) k
      cross join lateral (
        select max(x.ends_at) as last_end
        from private.post_activations a join private.entitlements x on x.id = a.entitlement_id
        where a.owner_id = k.owner_id and a.released_at is null and a.post_id is not null
          and x.package_id is null and x.source = 'retail_paid' and x.status = 'active'
          and x.ends_at <= statement_timestamp() + interval '2 minutes'
      ) h
    where h.last_end is not null
    order by h.last_end desc, k.package_id
    limit p_limit
  loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(r.owner_id::text,2408)) then continue; end if;
    n_documents := n_documents + internal.refresh_package_documents(r.package_id);
    n_paused := n_paused + internal.slot_package_release_paused(r.owner_id);
    continue when n_package_moved >= p_limit;
    if not exists(select 1 from internal.slot_package_waiting(r.package_id)) then
      -- Nothing waits: no move into this package can be failing.
      delete from private.slot_package_move_failures f
        where f.package_id = r.package_id and f.direction = 'into_package';
      continue;
    end if;
    -- The package's places are shared by its grants: its grants and its row,
    -- as api.activate_post takes them, without waiting.
    begin
      perform 1 from private.entitlements e where e.package_id = r.package_id and e.status = 'active'
        order by e.ends_at, e.id for update nowait;
      perform 1 from private.slot_packages k where k.id = r.package_id for update nowait;
    exception when lock_not_available then
      n_skipped := n_skipped + 1;
      perform internal.slot_package_move_failed(r.package_id, null, 'into_package', sqlstate);
      continue;
    end;
    delete from private.slot_package_move_failures f
      where f.package_id = r.package_id and f.post_id is null and f.direction = 'into_package';
    select n.places into places from internal.slot_package_now(r.owner_id) n where n.package_id = r.package_id;
    continue when places is null;
    select * into next_grant from private.entitlements e where e.package_id = r.package_id and e.status = 'active'
      and e.starts_at <= clock_timestamp() and e.ends_at > clock_timestamp() order by e.ends_at desc, e.id limit 1;
    continue when not found;
    held_back := 0;
    seen := '{}';
    failed := '{}';
    for waiting in select x.activation_id, x.post_id from internal.slot_package_waiting(r.package_id) x
        order by x.place_rank loop
      exit when n_package_moved >= p_limit or internal.slot_package_posts(r.package_id) + held_back >= places;
      seen := seen || waiting.post_id;
      begin
        select * into post from private.posts p where p.id = waiting.post_id for update skip locked;
        if not found then
          -- Another transaction holds the post: busy, tried again next run.
          held_back := held_back + 1;
          n_skipped := n_skipped + 1;
          failed := failed || waiting.post_id;
          perform internal.slot_package_move_failed(r.package_id, waiting.post_id, 'into_package', '55P03');
          continue;
        end if;
        select * into activation from private.post_activations a where a.id = waiting.activation_id
          and a.released_at is null and a.post_id = post.id;
        -- Recheck under the locks: the slot's paid run has ended (no renewal
        -- followed on) and the package may carry the post.
        if not found or coalesce(internal.slot_chain_paid_end(activation.entitlement_id) > clock_timestamp(), false)
            or not internal.entitlement_for_post_eligible(next_grant.id, post.id, post.owner_id) then
          held_back := held_back + 1;
          continue;
        end if;
        perform 1 from private.post_search_documents s where s.post_id = post.id for update nowait;
        update private.post_activations set released_at=clock_timestamp(), release_reason='entitlement_ended'
          where id=activation.id;
        insert into private.post_activations (post_id, entitlement_id, owner_id, activated_at, continued)
          values (post.id, next_grant.id, post.owner_id, clock_timestamp(), true);
        update private.post_search_documents set visible_until = next_grant.ends_at
          where post_id = post.id and kind <> 'event' and visible_until < next_grant.ends_at;
        n_package_moved := n_package_moved + 1;
      exception when others then
        held_back := held_back + 1;
        n_skipped := n_skipped + 1;
        failed := failed || waiting.post_id;
        perform internal.slot_package_move_failed(r.package_id, waiting.post_id, 'into_package', sqlstate);
      end;
    end loop;
    -- Posts that moved, can no longer move, or (when the run was not cut short
    -- by its limit) no longer wait for a place have nothing failing.
    delete from private.slot_package_move_failures f
      where f.package_id = r.package_id and f.direction = 'into_package' and f.post_id is not null
        and not (f.post_id = any(failed)) and (n_package_moved < p_limit or f.post_id = any(seen));
  end loop;
  -- 1c. Going below 5 (decision 11): in a package's last 7 days its posts move
  -- into free places of the same owner's paid Individual slots whose run lasts
  -- beyond the package's end (internal.individual_free_places), the most
  -- recently approved first (internal.slot_package_leaving), so at the
  -- package's end they are already in their Individual slots instead of the
  -- 3-day grace. A post a slot cannot carry (another area, more photos) tries
  -- the owner's other slots, the longest-running first, at most 20. Read by
  -- date: the packages ending within 7 days (entitlements_package_ends_idx), at
  -- most p_limit a run. A move is not a post going live (continued); the post's
  -- search document moves to the slot's end. Each post moves in its own
  -- subtransaction, as in 1b; a failure, or a post another transaction holds,
  -- is counted and recorded as in 1b (20261119151152).
  for r in
    select distinct e.package_id, e.owner_id from private.entitlements e
    where e.package_id is not null and e.status = 'active' and e.ends_at > statement_timestamp()
      and e.ends_at <= statement_timestamp() + interval '7 days' and e.starts_at <= statement_timestamp()
      -- B4: a renewed package keeps its posts (step 1d moves them into its next term).
      and not exists(select 1 from private.entitlements x where x.package_id = e.package_id
        and x.status = 'active' and x.starts_at > statement_timestamp())
    limit p_limit
  loop
    exit when n_package_moved >= p_limit;
    select n.ends_at into package_ends from internal.slot_package_now(r.owner_id) n where n.package_id = r.package_id;
    continue when package_ends is null;
    if not exists(select 1 from internal.individual_free_places(r.owner_id) f where f.runs_until > package_ends) then
      -- No free place to move into: no move out of this package can be
      -- failing (its record is cleared under the owner's fence).
      if exists(select 1 from private.slot_package_move_failures f
            where f.package_id = r.package_id and f.direction = 'out_of_package')
          and pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(r.owner_id::text,2408)) then
        delete from private.slot_package_move_failures f
          where f.package_id = r.package_id and f.direction = 'out_of_package';
      end if;
      continue;
    end if;
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(r.owner_id::text,2408)) then continue; end if;
    seen := '{}';
    failed := '{}';
    for waiting in select x.activation_id, x.post_id from internal.slot_package_leaving(r.package_id) x
        order by x.place_rank loop
      exit when n_package_moved >= p_limit;
      seen := seen || waiting.post_id;
      moved := false;
      for target in select f.entitlement_id, f.runs_until from internal.individual_free_places(r.owner_id) f
          where f.runs_until > package_ends order by f.runs_until desc, f.entitlement_id limit 20 loop
        begin
          select * into post from private.posts p where p.id = waiting.post_id for update skip locked;
          if not found then
            -- Another transaction holds the post: busy, tried again next run.
            n_skipped := n_skipped + 1;
            failed := failed || waiting.post_id;
            perform internal.slot_package_move_failed(r.package_id, waiting.post_id, 'out_of_package', '55P03');
            exit;
          end if;
          select * into activation from private.post_activations a where a.id = waiting.activation_id
            and a.released_at is null and a.post_id = post.id;
          exit when not found;
          select * into next_grant from private.entitlements e where e.id = target.entitlement_id for update skip locked;
          -- Recheck under the locks: the place is still free and may carry the post.
          continue when not found or internal.slot_posts_held(next_grant.id) >= next_grant.slot_capacity
            or not internal.entitlement_for_post_eligible(next_grant.id, post.id, post.owner_id);
          perform 1 from private.post_search_documents s where s.post_id = post.id for update nowait;
          update private.post_activations set released_at=clock_timestamp(), release_reason='entitlement_ended'
            where id=activation.id;
          insert into private.post_activations (post_id, entitlement_id, owner_id, activated_at, continued)
            values (post.id, next_grant.id, post.owner_id, clock_timestamp(), true);
          update private.post_search_documents set visible_until = target.runs_until
            where post_id = post.id and kind <> 'event' and visible_until < target.runs_until;
          moved := true;
        exception when others then
          n_skipped := n_skipped + 1;
          failed := failed || waiting.post_id;
          perform internal.slot_package_move_failed(r.package_id, waiting.post_id, 'out_of_package', sqlstate);
          exit;
        end;
        exit when moved;
      end loop;
      if moved then
        n_downsized := n_downsized + 1;
        n_package_moved := n_package_moved + 1;
      end if;
    end loop;
    delete from private.slot_package_move_failures f
      where f.package_id = r.package_id and f.direction = 'out_of_package' and f.post_id is not null
        and not (f.post_id = any(failed)) and (n_package_moved < p_limit or f.post_id = any(seen));
  end loop;
  -- 1d. A renewed package (B4). Housekeeping when the new term has a place
  -- for every post (they are funded into it at read time,
  -- internal.slot_chain_end); with fewer places it chooses the posts that
  -- stay. When its next term starts, the posts still in the grants of the
  -- term that ended move into it, up to its places: first
  -- the posts the owner chose when renewing (in their order), then the most
  -- recently approved. The old activation is released as entitlement_ended,
  -- the new one is continued (not a post going live) and the search document
  -- moves to the new end. A post that does not fit is left in the ended grant
  -- and ends normally (the lifecycle job, which runs after this sweep, hides
  -- it with the 3-day grace). Read from the package grants that have not
  -- ended (entitlements_package_ends_idx), at most p_limit packages a run;
  -- locks are tried without waiting, as in 1b, and a busy post keeps its
  -- place for the next run.
  for r in
    select distinct x.package_id, x.owner_id from private.entitlements x
    where x.package_id is not null and x.status = 'active' and x.ends_at > statement_timestamp()
      and x.starts_at <= statement_timestamp()
      and exists(select 1 from private.entitlements g join private.post_activations a on a.entitlement_id = g.id
        where g.package_id = x.package_id and g.ends_at <= statement_timestamp() and g.ends_at >= x.starts_at
          and a.released_at is null and a.post_id is not null)
    limit p_limit
  loop
    exit when n_package_moved >= p_limit;
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(r.owner_id::text,2408)) then continue; end if;
    begin
      perform 1 from private.entitlements e where e.package_id = r.package_id and e.status = 'active'
        order by e.ends_at, e.id for update nowait;
      perform 1 from private.slot_packages k where k.id = r.package_id for update nowait;
    exception when lock_not_available then
      n_skipped := n_skipped + 1;
      continue;
    end;
    select n.places into places from internal.slot_package_now(r.owner_id) n where n.package_id = r.package_id;
    continue when places is null;
    select * into next_grant from private.entitlements e where e.package_id = r.package_id and e.status = 'active'
      and e.starts_at <= clock_timestamp() and e.ends_at > clock_timestamp()
      order by e.ends_at desc, e.slot_capacity desc, e.id limit 1;
    continue when not found;
    -- The posts the owner chose to keep, from the renewal's order.
    keep := coalesce((select array(select jsonb_array_elements_text(pay.snapshot->'keep_post_ids')::uuid)
      from private.entitlements e join private.payments pay on pay.id = e.payment_id
      where e.package_id = r.package_id and e.status = 'active' and e.starts_at <= clock_timestamp()
        and e.ends_at > clock_timestamp() and pay.snapshot->>'category' = 'slot_package_renewal'
        and jsonb_typeof(pay.snapshot->'keep_post_ids') = 'array'
      order by e.starts_at desc, e.id limit 1), '{}');
    select count(*)::integer into held_back from private.post_activations a
      join private.entitlements c on c.id = a.entitlement_id
      where a.released_at is null and c.package_id = r.package_id and c.ends_at > clock_timestamp();
    for waiting in
      select a.id as activation_id, a.post_id from private.post_activations a
        join private.entitlements g on g.id = a.entitlement_id
        join private.posts p on p.id = a.post_id
      where g.package_id = r.package_id and g.ends_at <= clock_timestamp() and a.released_at is null
      order by coalesce(array_position(keep, a.post_id), 2147483647), p.published_at desc nulls last, a.id
    loop
      exit when n_package_moved >= p_limit or held_back >= places;
      begin
        select * into post from private.posts p where p.id = waiting.post_id for update skip locked;
        if not found then
          -- Another transaction holds the post: it keeps its place, tried again next run.
          held_back := held_back + 1;
          n_skipped := n_skipped + 1;
          continue;
        end if;
        select * into activation from private.post_activations a where a.id = waiting.activation_id
          and a.released_at is null and a.post_id = post.id;
        continue when not found
          or not internal.entitlement_for_post_eligible(next_grant.id, post.id, post.owner_id);
        perform 1 from private.post_search_documents s where s.post_id = post.id for update nowait;
        update private.post_activations set released_at=clock_timestamp(), release_reason='entitlement_ended'
          where id=activation.id;
        insert into private.post_activations (post_id, entitlement_id, owner_id, activated_at, continued)
          values (post.id, next_grant.id, post.owner_id, clock_timestamp(), true);
        update private.post_search_documents set visible_until = next_grant.ends_at
          where post_id = post.id and kind <> 'event' and visible_until < next_grant.ends_at;
        held_back := held_back + 1;
        n_package_moved := n_package_moved + 1;
        n_renewed := n_renewed + 1;
      exception when others then
        held_back := held_back + 1;
        n_skipped := n_skipped + 1;
      end;
    end loop;
  end loop;
  -- 2. Reminders: one per grant (so one per slot end, whatever the retries),
  -- for an Individual slot ending within 3 days with no renewal following it.
  with due as (
    select g.id, g.owner_id from private.entitlements g
      join private.payment_lines l on l.id=g.payment_line_id
      join private.plan_versions v on v.id=l.plan_version_id
    where g.source='retail_paid' and g.status='active' and internal.individual_slot_plan(v.plan_code)
      and g.ends_at>statement_timestamp() and g.ends_at<=statement_timestamp()+interval '3 days'
      and internal.slot_renewal_due(g.id, g.owner_id)
      -- not when even the shortest slot would outlast a posting route approval
      and coalesce(internal.slot_approval_ends(g.owner_id)>=g.ends_at+interval '30 days',true)
      and not exists(select 1 from private.outbox_events o where o.dedupe_key='slot_renewal_reminder:'||g.id)
    order by g.ends_at, g.id limit p_limit
  )
  insert into private.outbox_events (kind, subject_id, owner_id, dedupe_key)
    select 'slot_renewal_reminder', d.id, d.owner_id, 'slot_renewal_reminder:'||d.id from due d
    on conflict (dedupe_key) do nothing;
  get diagnostics n_reminders = row_count;
  -- 2b. Package renewal reminders (B4): 14 days and 3 days before a running
  -- package ends while it can still be renewed (nothing renews
  -- automatically), one per package, end and mark. Same kind as the
  -- Individual slot reminder; its subject is the package's grant that ends
  -- last, which the claim reads as a package reminder.
  with due as (
    select g.id, g.owner_id, 'package_renewal_reminder:'||g.package_id||':'
        ||floor(extract(epoch from g.ends_at))::bigint||':'
        ||case when g.ends_at <= statement_timestamp() + interval '3 days' then '3d' else '14d' end as dedupe_key
    from (select distinct on (e.package_id) e.id, e.owner_id, e.package_id, e.ends_at from private.entitlements e
        where e.package_id is not null and e.status = 'active' and e.starts_at <= statement_timestamp()
          and e.ends_at > statement_timestamp() and e.ends_at <= statement_timestamp() + interval '14 days'
        order by e.package_id, e.ends_at desc, e.id) g
    where internal.slot_packages_on_sale()
      and internal.slot_package_renewal_end(g.owner_id, g.package_id) = g.ends_at
      and exists(select 1 from private.current_account_access a where a.id = g.owner_id)
  )
  insert into private.outbox_events (kind, subject_id, owner_id, dedupe_key)
    select 'slot_renewal_reminder', d.id, d.owner_id, d.dedupe_key from due d
    where not exists(select 1 from private.outbox_events o where o.dedupe_key = d.dedupe_key)
    order by d.dedupe_key limit p_limit
    on conflict (dedupe_key) do nothing;
  get diagnostics n_package_reminders = row_count;
  n_reminders := n_reminders + n_package_reminders;
  -- 3. Recorded failures (20261119151152): those last seen 7 days ago of a
  -- package that ended over a day ago go (slot_package_move_failures_last_idx,
  -- at most p_limit a run); no step above can still write them, and rows
  -- another transaction holds are skipped. The current ones that are stuck
  -- (internal.slot_package_move_stuck) are counted, and each is reported once
  -- for an alert (alerted_at; a new failure run after 15 quiet minutes may be
  -- reported again): the oldest 20 not reported yet, with their package, post,
  -- direction, tries, first failure and reason, marked under the owner's
  -- fence (tried, never waited for; a busy owner's row is reported next run).
  delete from private.slot_package_move_failures f where f.id in (select x.id
    from private.slot_package_move_failures x where x.last_failed_at < statement_timestamp() - interval '7 days'
      and not exists(select 1 from private.entitlements e where e.package_id = x.package_id
        and e.ends_at > statement_timestamp() - interval '1 day')
    order by x.last_failed_at limit p_limit for update skip locked);
  stuck := '[]'::jsonb;
  stuck_count := 0;
  for target in
    select f.id, f.package_id, f.post_id, f.direction, f.tries, f.first_failed_at, f.reason, f.alerted_at,
      k.owner_id
    from private.slot_package_move_failures f
      left join private.slot_packages k on k.id = f.package_id
    where f.last_failed_at >= statement_timestamp() - interval '15 minutes'
      and internal.slot_package_move_stuck(f.first_failed_at, (select max(e.ends_at) from private.entitlements e
        where e.package_id = f.package_id and e.status = 'active'), f.tries, f.reason)
    order by f.first_failed_at, f.id
  loop
    stuck_count := stuck_count + 1;
    continue when target.alerted_at is not null or jsonb_array_length(stuck) >= 20 or target.owner_id is null
      or not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(target.owner_id::text,2408));
    update private.slot_package_move_failures set alerted_at = clock_timestamp() where id = target.id;
    stuck := stuck || jsonb_build_array(jsonb_build_object('package_id', target.package_id,
      'post_id', target.post_id, 'direction', target.direction, 'tries', target.tries,
      'first_failed_at', target.first_failed_at, 'reason', target.reason));
  end loop;
  return jsonb_build_object('moved', n_moved, 'reminders', n_reminders, 'package_moved', n_package_moved,
    'package_documents', n_documents, 'package_downsized', n_downsized, 'package_skipped', n_skipped,
    'package_paused_released', n_paused, 'package_stuck', stuck_count, 'package_stuck_moves', stuck,
    'package_renewed', n_renewed);
end;
$function$;
alter function internal.run_slot_renewals(integer) owner to postgres;
revoke all on function internal.run_slot_renewals(integer) from public, anon, authenticated, service_role;
grant execute on function internal.run_slot_renewals(integer) to service_role;

commit;
