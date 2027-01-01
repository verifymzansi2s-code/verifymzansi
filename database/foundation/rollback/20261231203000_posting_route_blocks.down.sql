-- Reviewed rollback for updates/20261231203000_posting_route_blocks.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so; prefer a forward fix. The website needs no change. It
-- puts back the twelve earlier bodies and removes the new triggers, functions and
-- tables. It refuses (55000) once anything was recorded for a posting route: an
-- approval, a confirmed person, a block, a hold, an answer or a setting other
-- than off. It also refuses once a part of the update was changed, or another
-- function uses the new ones; fix forward then.
begin;
set local lock_timeout='5s';

do $$
declare fn record; body text; tables text; dependants text; waiting boolean:=true; done boolean:=true;
begin
  -- Hold the functions until the end: this rewrites each one's catalogue row
  -- with the setting it already has, so another transaction that replaces one of
  -- them waits or stops, and what is checked below is what is replaced.
  for fn in select to_regprocedure(v.signature) as signature from (values
      ('internal.same_identity(uuid,uuid)'),
      ('internal.assess_identity_upload(uuid,text,text,text)'),
      ('internal.slot_limit_key(uuid)'),
      ('internal.lift_frontend_account_restriction(uuid,integer,text)'),
      ('internal.slot_approval_ends(uuid)'),
      ('internal.member_second_step(uuid,jsonb)'),
      ('internal.posting_permission_key(uuid,uuid)'),
      ('internal.phone_number_banned(text)'),
      ('internal.phone_number_banned_for(uuid,text)'),
      ('internal.profile_guard()'),
      ('internal.enter_partner_code(text)'),
      ('internal.payment_delivery_commission(uuid)'),
      ('internal.posting_route_blocked(text,text)'),
      ('internal.public_email_domain(text)'),
      ('internal.posting_route_identity_clash(uuid,text)'),
      ('internal.posting_route_related(uuid,uuid)'),
      ('internal.posting_route_partner_conflict(uuid,uuid)'),
      ('internal.assert_posting_route_staff(uuid,uuid,text)'),
      ('internal.record_posting_route_staff_answer(uuid,boolean)'),
      ('internal.record_posting_route_id_holds(uuid)'),
      ('internal.clear_posting_route_id_holds(uuid,text)'),
      ('internal.posting_route_held(uuid)'),
      ('internal.free_posting_route_phone(uuid,text)'),
      ('internal.finish_posting_route_lift(uuid)'),
      ('internal.propose_posting_route_block_release(uuid,text)'),
      ('internal.review_posting_route_block_release(uuid,timestamp with time zone,boolean)'),
      ('internal.posting_route_permission_guard()'),
      ('internal.posting_route_identity_guard()'),
      ('internal.posting_route_fact_guard()'),
      ('internal.posting_route_phone_guard()'),
      ('internal.posting_route_id_refused()'),
      ('internal.posting_route_ban_effect()')
    ) v(signature) where to_regprocedure(v.signature) is not null loop
    if (select p.proisstrict from pg_proc p where p.oid=fn.signature) then
      raise exception 'posting route blocks rollback precondition: the settings or grants of % were changed',fn.signature using errcode='55000';
    end if;
    execute format('alter function %s called on null input',fn.signature);
  end loop;
  for fn in select * from (values
      ('internal.same_identity(uuid,uuid)','535e5c87d944edd45bd2b3dce28f98b6','f61e4ce92737768230a6b80268b80f2d',false,'','s'),
      ('internal.assess_identity_upload(uuid,text,text,text)','ec8355fe3797a0ecdc58a0d8494c1cb5','adb182d0629314c7fe7e08e98d2383f2',true,'service_role','s'),
      ('internal.slot_limit_key(uuid)','1c6f86c48a2aee77dd7a830c9edba7d2','f22161828e96525602a1785136a59838',false,'','v'),
      ('internal.lift_frontend_account_restriction(uuid,integer,text)','6cf9c2c147cf3d684583866c9c81a33a','73545bbde8d4e6188abcf0b11281d5a4',true,'authenticated','v'),
      ('internal.slot_approval_ends(uuid)','0d275aee161c90cae95ed61cdf284529','6a96ae9eb99a135f851d521000975bc0',false,'','v'),
      ('internal.member_second_step(uuid,jsonb)','f6c34233b52010f88a6613d3c7789789','5db3717cd02df042c2a2d2182259a486',true,'','v'),
      ('internal.posting_permission_key(uuid,uuid)','ee441ba79668a66eaae5900c597001d9','e68443e62e1e9a76d40ab6b4a264c0a6',false,'','v'),
      ('internal.phone_number_banned(text)','07c5a85df974869e998f05d22ba00240','8044572614b6fce6a0a8d0d9b699f102',false,'','s'),
      ('internal.phone_number_banned_for(uuid,text)','38ee50fb1e1f49225e3a45dfaaa09252','5902d263db6c64ced922fcf722a37623',false,'','s'),
      ('internal.profile_guard()','ca4c4a157f59c30e1c1cc8f4ba8413af','ffef6878d6a22b7139eb6443752114bc',false,'','v'),
      ('internal.enter_partner_code(text)','080448ecb3758866510ea2d349ad119f','88854c2afaab6d612622442e2f6952c0',true,'authenticated','v'),
      ('internal.payment_delivery_commission(uuid)','3703e545a484a08b9f5565938c84dc43','666b863b4dfb2e7b4177633c0cdec91d',false,'','v'),
      ('internal.staff_actor(text)','269f0871f156f57c029cedcab72f6c3f','269f0871f156f57c029cedcab72f6c3f',true,'','v'),
      ('internal.append_only_guard()','dfac5657b00f4d86a399e04e44d2ea59','dfac5657b00f4d86a399e04e44d2ea59',false,'','v'),
      ('internal.lock_evidence_subject(uuid)','3ef77cf81542607c0ba91f6687255f01','3ef77cf81542607c0ba91f6687255f01',false,'','v'),
      ('internal.current_verified_identity(uuid)','21ddcbe302db51a56431583aedae6957','21ddcbe302db51a56431583aedae6957',false,'','v'),
      ('internal.posting_route_mode(text)','7f16f23615938c078778aa959ae84131','7f16f23615938c078778aa959ae84131',false,'','s'),
      ('internal.assert_staff_not_referrer(uuid,uuid)','1e9fa59ac5ab01018789e91e882e4363','1e9fa59ac5ab01018789e91e882e4363',false,'','v'),
      ('internal.retention_reason(text)','e452f846d3d2bcff13706c6e315bb53b','e452f846d3d2bcff13706c6e315bb53b',false,'','v'),
      ('internal.posting_route_blocked(text,text)',null::text,'82ca05be81db8a6e2a86b56aa803f314',false,'','s'),
      ('internal.public_email_domain(text)',null::text,'2f9012bcdeb637a2e679023b4e2b660a',false,'','i'),
      ('internal.posting_route_identity_clash(uuid,text)',null::text,'b38dce514293ee7edef7d24880ae37a5',false,'','s'),
      ('internal.posting_route_related(uuid,uuid)',null::text,'d5cb811b5568d9abff6b0bad94e3ec43',false,'','s'),
      ('internal.posting_route_partner_conflict(uuid,uuid)',null::text,'3a3a6d1904ffbe59babdb414ef6e4f4c',false,'','s'),
      ('internal.assert_posting_route_staff(uuid,uuid,text)',null::text,'87dfd121f77b6f13f624519b2cdec11a',false,'','v'),
      ('internal.record_posting_route_staff_answer(uuid,boolean)',null::text,'6ddfa0b15816e767ea406f08e946cf54',false,'','v'),
      ('internal.record_posting_route_id_holds(uuid)',null::text,'597a6906331128f9301c434eaf9c4463',false,'','v'),
      ('internal.clear_posting_route_id_holds(uuid,text)',null::text,'83ac967a6759d3af3e6cf1c314c1dc02',false,'','v'),
      ('internal.posting_route_held(uuid)',null::text,'49fa90eb08a9db58b6d97ad2d068a1b1',false,'','s'),
      ('internal.free_posting_route_phone(uuid,text)',null::text,'dbfc49ae6abd5c38e03e56afddbc2600',false,'','v'),
      ('internal.finish_posting_route_lift(uuid)',null::text,'2e8f76be684e7249939c775f11a8f75a',false,'','v'),
      ('internal.propose_posting_route_block_release(uuid,text)',null::text,'2671df9edae9034cd464543576afa27a',false,'','v'),
      ('internal.review_posting_route_block_release(uuid,timestamp with time zone,boolean)',null::text,'6f613a6ea35d949e49c6fffe5a0723ae',false,'','v'),
      ('internal.posting_route_permission_guard()',null::text,'e938fc7203fa361d289505b977a2f03e',false,'','v'),
      ('internal.posting_route_identity_guard()',null::text,'58bcb8c97b24f910bc50433e3a1b005f',false,'','v'),
      ('internal.posting_route_fact_guard()',null::text,'1a2f4306723bf8ef19216525a014f909',false,'','v'),
      ('internal.posting_route_phone_guard()',null::text,'e8e9814e10fb3c12deea6beaf35f5682',false,'','v'),
      ('internal.posting_route_id_refused()',null::text,'f663fb83290f458d4d5361cf9ff8f6a2',false,'','v'),
      ('internal.posting_route_ban_effect()',null::text,'8bb033bfdf824ce4a306f77203b347eb',false,'','v')
    ) v(signature,reviewed,applied,definer,member,volatility) loop
    select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p where p.oid=to_regprocedure(fn.signature);
    waiting:=waiting and body is not distinct from fn.reviewed;
    done:=done and body is not distinct from fn.applied;
    if body is distinct from fn.reviewed and body is distinct from fn.applied then
      raise exception 'posting route blocks rollback precondition: % is not the reviewed body (%)',fn.signature,coalesce(body,'missing') using errcode='55000';
    end if;
    -- "create or replace" and the grants below would put these back silently.
    if body is not null and (not exists(select 1 from pg_proc p where p.oid=to_regprocedure(fn.signature)
        and pg_get_userbyid(p.proowner)='postgres' and p.prosecdef=fn.definer and not p.proisstrict
        and p.provolatile=fn.volatility::"char" and p.proconfig=array['search_path=pg_catalog'])
      or exists(select 1 from (values('anon'),('authenticated'),('service_role')) r(role)
        where has_function_privilege(r.role,to_regprocedure(fn.signature),'execute') <> (fn.member=r.role)
          or has_function_privilege(r.role,to_regprocedure(fn.signature),'execute with grant option'))) then
      raise exception 'posting route blocks rollback precondition: the settings or grants of % were changed',fn.signature using errcode='55000';
    end if;
  end loop;
  tables:=(select md5(string_agg(x.line,E'\n' order by x.line collate "C")) from (
      select 'column '||c.relname||'.'||a.attname||' '||format_type(a.atttypid,a.atttypmod)||' '||a.attnotnull||' '||coalesce(pg_get_expr(d.adbin,d.adrelid),'') as line
        from pg_class c join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
          left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
        where c.relnamespace='private'::regnamespace and c.relname in ('posting_route_identities','posting_route_blocks','posting_route_id_holds','posting_route_staff_answers') and c.relkind='r'
      union all select 'table '||c.relname||' '||c.relrowsecurity||' '||pg_get_userbyid(c.relowner)||' '||
          exists(select 1 from unnest(array['anon','authenticated','service_role']) r(role) where has_any_column_privilege(r.role,c.oid,'select,insert,update,references')
            or has_table_privilege(r.role,c.oid,'delete,truncate,trigger'))
        from pg_class c where c.relnamespace='private'::regnamespace and c.relname in ('posting_route_identities','posting_route_blocks','posting_route_id_holds','posting_route_staff_answers') and c.relkind='r'
      union all select 'constraint '||k.conname||' '||k.convalidated||' '||pg_get_constraintdef(k.oid) from pg_constraint k
        where k.conrelid in (select c.oid from pg_class c where c.relnamespace='private'::regnamespace and c.relname in ('posting_route_identities','posting_route_blocks','posting_route_id_holds','posting_route_staff_answers')) and k.contype<>'n'
      union all select 'index '||pg_get_indexdef(i.indexrelid)||' '||i.indisvalid from pg_index i
        where i.indrelid in (select c.oid from pg_class c where c.relnamespace='private'::regnamespace and c.relname in ('posting_route_identities','posting_route_blocks','posting_route_id_holds','posting_route_staff_answers'))
      union all select 'trigger '||t.tgenabled::text||' '||pg_get_triggerdef(t.oid) from pg_trigger t join pg_class c on c.oid=t.tgrelid
        where not t.tgisinternal and c.relnamespace='private'::regnamespace and (c.relname in ('posting_route_identities','posting_route_blocks','posting_route_id_holds','posting_route_staff_answers')
          or t.tgname in ('posting_route_permission_guard','posting_route_identity_guard','posting_route_fact_guard','posting_route_phone_guard','posting_route_check_refused','posting_route_check_returned','posting_route_ban','posting_route_ban_lifted'))) x);
  if not done or tables is distinct from 'dc39360b1a6ca027f8485bdb7bfbf74e' then
    raise exception 'posting route blocks rollback precondition: this is not the unchanged update; fix forward' using errcode='55000'; end if;
  -- Postgres does not record which functions a function body calls.
  select string_agg(p.oid::regprocedure::text,', ' order by p.oid::regprocedure::text) into dependants
    from pg_proc p join pg_namespace n on n.oid=p.pronamespace
    where n.nspname in('api','internal','private','public')
      and coalesce(pg_get_function_sqlbody(p.oid),p.prosrc) ~* 'posting_route_identities|posting_route_blocks|posting_route_id_holds|posting_route_staff_answers|posting_route_blocked|public_email_domain|posting_route_identity_clash|posting_route_related|posting_route_partner_conflict|assert_posting_route_staff|record_posting_route_staff_answer|record_posting_route_id_holds|clear_posting_route_id_holds|posting_route_held|free_posting_route_phone|finish_posting_route_lift|propose_posting_route_block_release|review_posting_route_block_release|posting_route_permission_guard|posting_route_identity_guard|posting_route_fact_guard|posting_route_phone_guard|posting_route_id_refused|posting_route_ban_effect'
      and p.oid not in(select to_regprocedure(v.signature)::oid from (values
        ('internal.same_identity(uuid,uuid)'),
        ('internal.assess_identity_upload(uuid,text,text,text)'),
        ('internal.slot_limit_key(uuid)'),
        ('internal.lift_frontend_account_restriction(uuid,integer,text)'),
        ('internal.slot_approval_ends(uuid)'),
        ('internal.member_second_step(uuid,jsonb)'),
        ('internal.posting_permission_key(uuid,uuid)'),
        ('internal.phone_number_banned(text)'),
        ('internal.phone_number_banned_for(uuid,text)'),
        ('internal.profile_guard()'),
        ('internal.enter_partner_code(text)'),
        ('internal.payment_delivery_commission(uuid)'),
        ('internal.posting_route_blocked(text,text)'),
        ('internal.public_email_domain(text)'),
        ('internal.posting_route_identity_clash(uuid,text)'),
        ('internal.posting_route_related(uuid,uuid)'),
        ('internal.posting_route_partner_conflict(uuid,uuid)'),
        ('internal.assert_posting_route_staff(uuid,uuid,text)'),
        ('internal.record_posting_route_staff_answer(uuid,boolean)'),
        ('internal.record_posting_route_id_holds(uuid)'),
        ('internal.clear_posting_route_id_holds(uuid,text)'),
        ('internal.posting_route_held(uuid)'),
        ('internal.free_posting_route_phone(uuid,text)'),
        ('internal.finish_posting_route_lift(uuid)'),
        ('internal.propose_posting_route_block_release(uuid,text)'),
        ('internal.review_posting_route_block_release(uuid,timestamp with time zone,boolean)'),
        ('internal.posting_route_permission_guard()'),
        ('internal.posting_route_identity_guard()'),
        ('internal.posting_route_fact_guard()'),
        ('internal.posting_route_phone_guard()'),
        ('internal.posting_route_id_refused()'),
        ('internal.posting_route_ban_effect()')
      ) v(signature));
  if dependants is not null then
    raise exception 'posting route blocks rollback precondition: other functions use the new ones: %; fix forward',dependants using errcode='55000'; end if;
  -- Nothing may be recorded between the check and the end of the rollback.
  lock table private.posting_route_settings,private.posting_route_permissions,private.posting_route_identities,
    private.posting_route_blocks,
    private.posting_route_id_holds,
    private.posting_route_staff_answers in access exclusive mode;
  if exists(select 1 from private.posting_route_permissions) or exists(select 1 from private.posting_route_settings s where s.mode<>'off')
    or exists(select 1 from private.posting_route_identities)
    or exists(select 1 from private.posting_route_blocks)
    or exists(select 1 from private.posting_route_id_holds)
    or exists(select 1 from private.posting_route_staff_answers) then
    raise exception 'posting route blocks rollback precondition: posting route records exist; keep them and fix forward' using errcode='55000';
  end if;
end$$;

drop trigger posting_route_permission_guard on private.posting_route_permissions;
drop trigger posting_route_identity_guard on private.posting_route_identities;
drop trigger posting_route_fact_guard on private.accepted_identity_facts;
drop trigger posting_route_phone_guard on private.verification_phone_proofs;
drop trigger posting_route_check_refused on private.identity_checks;
drop trigger posting_route_check_returned on private.verification_return_requests;
drop trigger posting_route_ban on private.frontend_account_restrictions;
drop trigger posting_route_ban_lifted on private.frontend_account_restrictions;

CREATE OR REPLACE FUNCTION internal.same_identity(p_one uuid, p_other uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select coalesce(p_one = p_other, false)
    or exists(select 1 from private.accepted_identity_facts a
      join private.accepted_identity_facts b on b.identity_hmac=a.identity_hmac
      where a.owner_id=p_one and b.owner_id=p_other);
$function$;
alter function internal.same_identity(uuid,uuid) owner to postgres;
revoke all on function internal.same_identity(uuid,uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.assess_identity_upload(p_owner uuid, p_fingerprint text, p_document_sha256 text, p_selfie_sha256 text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare risk integer:=0; blocked boolean;
begin
  if p_owner is null or p_fingerprint !~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'
    or p_document_sha256 !~ '^[a-f0-9]{64}$' or p_selfie_sha256 !~ '^[a-f0-9]{64}$' then raise exception 'bounded processing receipt required' using errcode='22023'; end if;
  blocked:=exists(select 1 from private.banned_identities b where b.identity_hmac=p_fingerprint and b.retain_until>clock_timestamp())
    or exists(select 1 from private.accepted_identity_facts f where f.owner_id<>p_owner and f.identity_hmac=p_fingerprint and f.revoked_at is null);
  if exists(select 1 from private.accepted_identity_facts f where f.owner_id<>p_owner and f.identity_hmac=p_fingerprint and f.revoked_at is null)
    or exists(select 1 from private.evidence_artifacts a where a.owner_id<>p_owner and a.content_sha256 in(p_document_sha256,p_selfie_sha256) and a.state in('clean','uploaded')) then risk:=75; end if;
  if (select count(*) from private.verification_identity_submissions s where s.owner_id=p_owner and s.created_at>clock_timestamp()-interval '24 hours')>=3 then risk:=greatest(risk,80); end if;
  return jsonb_build_object('blocked',blocked,'risk_score',risk);
end;
$function$;
alter function internal.assess_identity_upload(uuid,text,text,text) owner to postgres;
revoke all on function internal.assess_identity_upload(uuid,text,text,text) from public, anon, authenticated, service_role;
grant execute on function internal.assess_identity_upload(uuid,text,text,text) to service_role;

CREATE OR REPLACE FUNCTION internal.slot_limit_key(p_owner uuid)
 RETURNS text
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  -- What an account's Individual slots are counted under: its accepted ID
  -- review; else its posting route approval, the open one before the last ended
  -- one; else the last ID review it had (internal.individual_slot_identity).
  select coalesce(internal.current_verified_identity(p_owner),
    (select r.route_key from private.posting_route_permissions r where r.owner_id=p_owner
      order by (r.ended_at is null) desc, r.granted_at desc, r.id desc limit 1),
    internal.individual_slot_identity(p_owner));
$function$;
alter function internal.slot_limit_key(uuid) owner to postgres;
revoke all on function internal.slot_limit_key(uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.lift_frontend_account_restriction(p_restriction uuid, p_expected_version integer, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('account:restore');subject uuid;review_reason text;
  x private.frontend_account_restrictions;d private.decisions;binding private.identity_ban_bindings;replacement private.identity_ban_bindings;
begin
  review_reason:=internal.retention_reason(p_reason);
  select account_id into subject from private.frontend_account_restrictions where id=p_restriction;
  if not found then raise exception 'restriction unavailable' using errcode='PT409';end if;
  perform internal.lock_verification_subject(subject);
  select * into x from private.frontend_account_restrictions where id=p_restriction for update;
  select * into d from private.decisions where id=x.decision_id;
  actor:=internal.staff_actor('account:restore');
  if actor in(subject,d.proposed_by,d.approved_by,x.reporter_id) then raise exception 'independent restriction lift required' using errcode='42501';end if;
  if p_expected_version is null or p_expected_version not between 1 and 2147483646 then raise exception 'represented restriction version required' using errcode='22023';end if;
  if x.lifted_at is not null then
    if x.lifted_by=actor and x.lift_reason=review_reason and x.version=p_expected_version+1 then return jsonb_build_object('restriction_id',x.id,'status','lifted','reused',true);end if;
    raise exception 'restriction lift changed' using errcode='PT409';
  end if;
  if x.version<>p_expected_version or x.ends_at<=clock_timestamp() then raise exception 'restriction changed or expired' using errcode='PT409';end if;
  update private.frontend_account_restrictions set version=version+1,lifted_at=clock_timestamp(),lifted_by=actor,lift_reason=review_reason where id=x.id;
  if x.kind='ban' then
    select * into binding from private.identity_ban_bindings where decision_id=d.id;
    if found then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(binding.identity_hmac,2701));
      if exists(select 1 from private.banned_identities b where b.identity_hmac=binding.identity_hmac and b.decision_id=d.id) then
        select i.* into replacement from private.identity_ban_bindings i join private.decisions other on other.id=i.decision_id
          where i.identity_hmac=binding.identity_hmac and i.decision_id<>d.id and i.retain_until>clock_timestamp() and other.status='approved'
          and not exists(select 1 from private.frontend_account_restrictions r where r.decision_id=other.id and not r.emergency and r.lifted_at is not null)
          order by i.approved_at desc,i.decision_id desc limit 1;
        if found then
          update private.banned_identities b set decision_id=replacement.decision_id,category=replacement.category,banned_at=replacement.approved_at,retain_until=replacement.retain_until
            where b.identity_hmac=binding.identity_hmac and b.decision_id=d.id;
        else delete from private.banned_identities b where b.identity_hmac=binding.identity_hmac and b.decision_id=d.id;end if;
      end if;
    end if;
  end if;
  perform internal.staff_actor('account:restore');return jsonb_build_object('restriction_id',x.id,'status','lifted');
end$function$;
alter function internal.lift_frontend_account_restriction(uuid,integer,text) owner to postgres;
revoke all on function internal.lift_frontend_account_restriction(uuid,integer,text) from public, anon, authenticated, service_role;
grant execute on function internal.lift_frontend_account_restriction(uuid,integer,text) to authenticated;

CREATE OR REPLACE FUNCTION internal.slot_approval_ends(p_owner uuid)
 RETURNS timestamp with time zone
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  -- Until when days may be sold to an account. No answer means no end: an
  -- accepted ID review, or an account that never had a posting route approval
  -- (the ID check decides about those). An approval that does not run now, or
  -- whose route is closed, answers -infinity: nothing may be sold.
  select case when internal.current_verified_identity(p_owner) is null
      and exists(select 1 from private.posting_route_permissions r where r.owner_id=p_owner)
    then coalesce((select r.expires_at from private.posting_route_permissions r
      where r.owner_id=p_owner and r.route_key=internal.posting_permission_key(p_owner, null)), '-infinity') end;
$function$;
alter function internal.slot_approval_ends(uuid) owner to postgres;
revoke all on function internal.slot_approval_ends(uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.member_second_step(p_actor uuid, p_claims jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if exists(select 1 from auth.mfa_factors f where f.user_id=p_actor and f.factor_type='totp' and f.status='verified') then
    -- Supabase's pattern: a verified factor means aal2, in the token and in
    -- the live session row (so a token cannot claim a step its session lacks).
    if p_claims->>'aal' is distinct from 'aal2' or not exists(select 1 from auth.sessions s
        where s.id::text=p_claims->>'session_id' and s.user_id=p_actor and s.aal='aal2') then
      raise exception 'second sign-in step required' using errcode='42501', detail='second_step_required';
    end if;
    return;
  end if;
  if exists(select 1 from private.organisation_admins a where a.account_id=p_actor)
    or exists(select 1 from private.frontend_business_checks c where c.owner_id=p_actor and c.status='approved'
      and c.revoked_at is null and c.expires_at>clock_timestamp()) then
    raise exception 'second sign-in step setup required' using errcode='42501', detail='second_step_setup_required';
  end if;
end;
$function$;
alter function internal.member_second_step(uuid,jsonb) owner to postgres;
revoke all on function internal.member_second_step(uuid,jsonb) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.posting_permission_key(p_owner uuid, p_post uuid)
 RETURNS text
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  -- An accepted ID review always comes first, whatever the post. Otherwise a
  -- running approval on an open route, while the account, phone, area and (for
  -- a company) sign-in email are still the ones checked. Company posts get no
  -- key here. A shop's post must be the owner's own, in the Business area, in
  -- the approved city, of a shop type everywhere it names one, serve customers
  -- at the shop (delivery may be added), and offer no other phone number than
  -- the checked one. Of a post with an edit copy only the owner, kind, area
  -- and city count here: the copy must meet every rule, and so must the post
  -- itself once the copy is applied to it.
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
      and (p_post is null or (r.route='shop_visit' and coalesce((
        select bool_and(coalesce(p.owner_id=p_owner and p.kind='business' and p.area='business' and p.city_id=r.city_id
            and (p.id<>p_post or (d.business_type in ('standalone_shop','mall_store')
              and coalesce(s.data#>>'{business_details,type}',d.business_type)=d.business_type
              and (access.how is null or (access.how->>'premises'=d.business_type
                and access.how->'methods' @> '["visit"]' and not access.how->'methods' @> '["travel"]' and coalesce(access.how->>'nationwide','false')='false'
                and coalesce(access.how->>'serviceAreas','') !~ '[^[:space:],]'))
              and coalesce(jsonb_typeof(s.data->'service_areas'),'null')='null'
              and not coalesce(s.data->'delivery_options' @> '["nationwide"]',false)
              -- The numbers stored for Call and WhatsApp.
              and not exists(select 1 from jsonb_each_text(s.contacts) c where c.key<>'custom' and c.value<>''
                and case when regexp_replace(c.value,'[ ()-]','','g') ~ '^(0|27|[+]27)[1-9][0-9]{8}$'
                  then '+27'||right(regexp_replace(c.value,'[ ()-]','','g'),9) end is distinct from r.phone)
              -- Every text of the post: no other number and no link to a chat.
              and not exists(select 1
                from (select p.title union all select p.description union all select p.locality_label
                  -- Texts and the names they are stored under: the name of a link
                  -- is shown with it. Coordinates in South Africa and the place
                  -- codes of a map link are not text; the photo lists hold
                  -- addresses of uploads.
                  union all select case when e.key='map_directions'
                      then regexp_replace(t#>>'{}','(?<![0-9.])-?[1-3][0-9][.][0-9]+|0x[0-9a-f]+:0x[0-9a-f]+|[?&](?:cid|query_place_id)=[0-9a-z_-]+'
                        '|(?<![a-z])place_id:(?![0-9])[0-9a-z_-]+|openstreetmap[.]org/(?:node|way|relation)/[0-9]+|(?:/|%2f)g(?:/|%2f)1[0-9a-z_]+','x','gi') else t#>>'{}' end
                    from jsonb_each(s.data) e cross join lateral (select
                      case when jsonb_typeof(e.value)='object' and e.key in ('business_details','category_details')
                        then e.value-array['mall_photos','venue_photos'] else e.value end as v) kept
                      cross join lateral (select jsonb_path_query(kept.v,'strict $.** ? (@.type()=="string")')
                        union all select jsonb_path_query(kept.v,'strict $.** ? (@.type()=="object").keyvalue().key')) x(t)
                ) typed(t)
                -- One spelling of every letter, digit and dot, without invisible
                -- characters; never more than is read below.
                cross join lateral (select left(regexp_replace(regexp_replace(lower(normalize(regexp_replace(typed.t,
                    '[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF]','','g'),NFKC)),
                  '\u3002|%e3%80%82|%ef%bc%8e|%ef%bd%a1','.','g'),'%(?:25)+(?=[0-9a-f]{2})','%','g'),10001) as t) plain
                -- As written, and with the encoded characters of a link decoded.
                cross join lateral (select plain.t union select string_agg(case when c[1] ~ '^%[2-7][0-9a-f]$'
                      then lower(chr(get_byte(decode(right(c[1],2),'hex'),0))) else c[1] end,'' order by n)
                    from regexp_matches(regexp_replace(plain.t,'%ef%bc%9([0-9])','\1','g'),'%[2-7][0-9a-f]|[^%]+|%','g')
                      with ordinality m(c,n) where plain.t ~ '%[2-7e]') said
                -- Opening hours, dates and company registration numbers are taken
                -- out; what stands between two digits becomes one space, or one
                -- plus sign.
                cross join lateral (select regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(said.t,
                  '(?<![0-9])(?:19|20)[0-9]{2}/[0-9]{6}/[0-9]{2}(?![0-9])','x','g'),
                  '(?<![0-9][^0-9a-z]{0,3})(?:(?:[01]?[0-9]|2[0-4])[:.h]?[0-5][05]'
                  ' ?(?:[-\u2010-\u2015]|to|until|till) ?(?:[01]?[0-9]|2[0-4])[:.h]?[0-5][05]'
                  '|[0-3]?[0-9][/.-][01]?[0-9][/.-](?:19|20)[0-9]{2}|(?:19|20)[0-9]{2}[/.-][01]?[0-9][/.-][0-3]?[0-9])'
                  '(?![0-9]|:[0-9]|[^0-9a-z]*[0-9][^0-9a-z]*[0-9](?![0-9]|[/:.h][0-9]|[^0-9a-z]{0,2}[a-z]{3}))',
                  'x','g'),'(?<=[0-9])[+](?![0-9(])',' ','g'),'[^0-9a-z+]+',' ','g'),' ?(?:[+] ?)+','+','g') as t) digits
                where length(plain.t)>10000
                  or said.t ~ '\m(?:wa[.]me|wa[.]link|whatsapp[.]com|t[.]me|telegram[.](?:me|org|dog)|signal[.](?:me|group|org)'
                    '|m[.]me|messenger[.]com|viber[.]com|line[.]me|lin[.]ee|discord[.](?:gg|com)|discordapp[.]com'
                    '|skype[.]com|wechat[.]com|weixin[.]qq[.]com|kik[.]me|imo[.]im|threema[.]id|zalo[.]me)\M'
                    '|\m(?:whatsapp|tg|sgnl|viber|skype)://?'
                  or digits.t ~ '[+](?!2[ +]?7)[1-9](?:[ +]?[0-9]){8}'
                    '|(?<![0-9])00(?!2[ +]?7)[1-9](?:[ +]?[0-9]){7}'
                    '|(?<![0-9][ +]?)00[ +](?!2[ +]?7)[1-9](?:[ +]?[0-9]){7}'
                  -- Without 0 or 27 in front: a mobile number, together, as 82 000 0000 or as 82 000 00 00.
                  or exists(select 1 from regexp_matches(digits.t,
                      '(?:(?<![0-9])(?:00[ +]?)?2[ +]?7[ +]?|(?<![0-9])0[ +]?)([1-9](?:[ +]?[0-9]){8})(?![0-9])'
                      '|(?<![0-9]|\mr ?)((?:6[0-9]|7[1-46-9]|8[1-4])(?:[ +]?[0-9]{3}[ +]?[0-9]{4}|[ +][0-9]{3}[ +][0-9]{2}[ +][0-9]{2}))(?![0-9])','g') n(found)
                    where '+27'||regexp_replace(coalesce(n.found[1],n.found[2]),'[^0-9]','','g') is distinct from r.phone))))
          ,false))
        from private.posts p
          left join private.business_details d on d.post_id=p.id
          left join private.post_presentations s on s.post_id=p.id
          cross join lateral (select nullif(s.data#>'{category_details,customer_access}','null'::jsonb) as how) access
        where p.id=p_post or p.id=(select copy.edit_of from private.posts copy where copy.id=p_post)
      ),false)))));
$function$;
alter function internal.posting_permission_key(uuid,uuid) owner to postgres;
revoke all on function internal.posting_permission_key(uuid,uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.phone_number_banned(p_phone text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select exists(select 1 from private.banned_phone_numbers n
    join private.banned_identities b on b.identity_hmac=n.identity_hmac
    where n.phone=p_phone and n.released_at is null and b.retain_until>clock_timestamp());
$function$;
alter function internal.phone_number_banned(text) owner to postgres;
revoke all on function internal.phone_number_banned(text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.phone_number_banned_for(p_owner uuid, p_phone text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.phone_number_banned(p_phone)
    or exists(select 1 from private.banned_phone_numbers n
      join private.banned_identities b on b.identity_hmac=n.identity_hmac
      join private.accepted_identity_facts f on f.identity_hmac=n.identity_hmac
      where n.phone=p_phone and f.owner_id=p_owner and b.retain_until>clock_timestamp());
$function$;
alter function internal.phone_number_banned_for(uuid,text) owner to postgres;
revoke all on function internal.phone_number_banned_for(uuid,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.profile_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if tg_op='UPDATE' then
    if new.account_id<>old.account_id or new.created_at<>old.created_at then
      raise exception 'profile identity is immutable' using errcode='23514'; end if;
    if old.legal_name_locked_at is not null and new.legal_name_locked_at is null then
      raise exception 'verified legal name lock cannot be removed' using errcode='23514'; end if;
    if old.legal_name_locked_at is not null and new.legal_name_fact_id=old.legal_name_fact_id
      and (new.legal_first_name,new.legal_last_name,new.display_name,new.legal_name_locked_at)
        is distinct from (old.legal_first_name,old.legal_last_name,old.display_name,old.legal_name_locked_at) then
      raise exception 'verified legal name is locked' using errcode='23514'; end if;
  end if;
  if new.legal_name_locked_at is not null and (tg_op='INSERT'
    or new.legal_name_fact_id is distinct from old.legal_name_fact_id) then
    if not exists(select 1 from private.accepted_identity_facts f
        join private.identity_submission_names n on n.submission_id=f.submission_id and n.owner_id=f.owner_id
        where f.id=new.legal_name_fact_id and f.owner_id=new.account_id and f.revoked_at is null
          and n.legal_first_name=new.legal_first_name and n.legal_last_name=new.legal_last_name)
      or new.display_name is distinct from new.legal_first_name||' '||new.legal_last_name then
      raise exception 'legal name lock requires accepted identity names' using errcode='23514'; end if;
  end if;
  return new;
end;
$function$;
alter function internal.profile_guard() owner to postgres;
revoke all on function internal.profile_guard() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.enter_partner_code(p_code text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); p private.partners; linked uuid;
begin
  if p_code is null or p_code !~ '^[A-Za-z0-9]{4,16}$' then
    raise exception 'invalid code' using errcode='22023',detail='partner_code_invalid'; end if;
  if not (internal.my_partner_code_box()->>'open')::boolean then
    raise exception 'a partner code can no longer be entered' using errcode='PT409',detail='partner_code_closed'; end if;
  select * into p from private.partners x where x.code=upper(p_code) and x.status='active';
  if not found then raise exception 'partner code not found' using errcode='PT404',detail='partner_code_unknown'; end if;
  if internal.same_identity(p.account_id,actor) then
    raise exception 'your own partner code does not count' using errcode='PT409',detail='partner_code_own'; end if;
  -- It may replace a record that names no partner; one partner, for good.
  insert into private.account_acquisitions(account_id,source,partner_id)
    values(actor,'partner',p.id)
    on conflict(account_id) do update set source='partner',partner_id=excluded.partner_id
      where account_acquisitions.partner_id is null
    returning account_id into linked;
  if linked is null then
    raise exception 'a partner code can no longer be entered' using errcode='PT409',detail='partner_code_closed'; end if;
  return jsonb_build_object('partner_code',p.code,'linked',true);
end;
$function$;
alter function internal.enter_partner_code(text) owner to postgres;
revoke all on function internal.enter_partner_code(text) from public, anon, authenticated, service_role;
grant execute on function internal.enter_partner_code(text) to authenticated;

CREATE OR REPLACE FUNCTION internal.payment_delivery_commission(p_payment_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare pay private.payments; partner private.partners; first_paid timestamptz; vat integer; made integer := 0;
begin
  -- The one commission rule (20261204101513_partner_programme.sql): a
  -- delivered payment of a member account (never a sponsor invoice payment).
  select * into pay from private.payments p where p.id = p_payment_id;
  if not found or pay.status <> 'complete' or pay.fulfillment_status <> 'fulfilled' or pay.owner_id is null
    or pay.snapshot ? 'organisation_id' then
    return 0;
  end if;
  -- The member's partner: active (which needs the accepted agreement), not
  -- the member and sharing no accepted ID review with them.
  select p.* into partner from private.account_acquisitions a join private.partners p on p.id = a.partner_id
    where a.account_id = pay.owner_id;
  if not found or partner.status <> 'active' or internal.same_identity(partner.account_id, pay.owner_id) then
    return 0;
  end if;
  -- Only payments in the 12 months after the member's first payment; a
  -- refunded first payment still starts the window.
  select min(p.completed_at) into first_paid from private.payments p
    where p.owner_id = pay.owner_id and p.completed_at is not null;
  if pay.completed_at >= first_paid + interval '12 months' then return 0; end if;
  -- 20% of each amount excluding VAT (the payment's own VAT rate).
  vat := (coalesce(pay.snapshot->'merchant_invoice', internal.payment_invoice_config())->>'vat_rate_bps')::integer;
  if exists(select 1 from private.payment_lines l where l.payment_id = pay.id) then
    insert into private.partner_commissions(partner_id, payment_id, payment_line_id, referred_account_id, base_cents, rate_bps,
        amount_cents, eligible_at)
      select partner.id, pay.id, l.id, pay.owner_id, b.base, 2000, floor(b.base::numeric*2000/10000),
        statement_timestamp()+interval '30 days'
      from private.payment_lines l
      cross join lateral (select l.amount_cents - round(l.amount_cents::numeric*vat/(10000+vat))::bigint as base) b
      where l.payment_id = pay.id and l.status = 'open' order by l.line_number
      on conflict (payment_line_id) where payment_line_id is not null do nothing;
  else
    insert into private.partner_commissions(partner_id, payment_id, referred_account_id, base_cents, rate_bps, amount_cents,
        eligible_at)
      select partner.id, pay.id, pay.owner_id, b.base, 2000, floor(b.base::numeric*2000/10000),
        statement_timestamp()+interval '30 days'
      from (select pay.amount_cents - round(pay.amount_cents::numeric*vat/(10000+vat))::bigint as base) b
      on conflict (payment_id) where payment_line_id is null do nothing;
  end if;
  get diagnostics made = row_count;
  return made;
end;
$function$;
alter function internal.payment_delivery_commission(uuid) owner to postgres;
revoke all on function internal.payment_delivery_commission(uuid) from public, anon, authenticated, service_role;

drop function internal.posting_route_ban_effect();
drop function internal.posting_route_id_refused();
drop function internal.posting_route_phone_guard();
drop function internal.posting_route_fact_guard();
drop function internal.posting_route_identity_guard();
drop function internal.posting_route_permission_guard();
drop function internal.review_posting_route_block_release(uuid,timestamp with time zone,boolean);
drop function internal.propose_posting_route_block_release(uuid,text);
drop function internal.finish_posting_route_lift(uuid);
drop function internal.free_posting_route_phone(uuid,text);
drop function internal.posting_route_held(uuid);
drop function internal.clear_posting_route_id_holds(uuid,text);
drop function internal.record_posting_route_id_holds(uuid);
drop function internal.record_posting_route_staff_answer(uuid,boolean);
drop function internal.assert_posting_route_staff(uuid,uuid,text);
drop function internal.posting_route_partner_conflict(uuid,uuid);
drop function internal.posting_route_related(uuid,uuid);
drop function internal.posting_route_identity_clash(uuid,text);
drop function internal.public_email_domain(text);
drop function internal.posting_route_blocked(text,text);
drop table private.posting_route_identities;
drop table private.posting_route_blocks;
drop table private.posting_route_id_holds;
drop table private.posting_route_staff_answers;

commit;
