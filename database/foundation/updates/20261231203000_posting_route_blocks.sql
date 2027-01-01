-- Posting routes, bans and staff separation (31 December 2026): the rules that
-- must stand before an approval on a posting route can be given. Both routes stay
-- off and no other setting can be stored, so nobody's ID check, posts, payments
-- or partner amounts change.
--
-- Four new private tables, closed to every API role:
-- 1. private.posting_route_identities: the person confirmed for a shop approval,
--    as a one-way fingerprint with a name. Never an accepted ID review.
-- 2. private.posting_route_blocks: the checked details of a banned account that
--    has or had an approval, for 5 years. An address and an email domain are
--    flags for staff only.
-- 3. private.posting_route_id_holds: a refused or returned ID check, until staff
--    clear it.
-- 4. private.posting_route_staff_answers: staff say that they are independent of
--    the account.
-- 20 new internal functions, without any grant, and 8 triggers:
-- 5. An approval needs two staff members with the right capability, a current
--    accepted ID review each and nothing that links them to the account, to its
--    partner or to one another; an owner in good standing with an authenticator
--    app; and no refused ID check, ban or block. An approval is not changed afterwards: only
--    paused, stopped, ended or shortened. A shop posts only with its person
--    confirmed.
-- 6. A ban of an account with an approval records its blocks; lifting the ban
--    lifts them. Two staff members can release one block.
-- 7. The same person is never accepted twice, by an ID review and an approval,
--    whichever comes first, under the lock both ID acceptances already take.
-- Twelve replaced bodies; no command, argument, result field or grant changes:
-- 8. internal.posting_permission_key: an approval that is held gives no key, and
--    none once the account had an accepted ID review after it: from then on
--    internal.slot_approval_ends and internal.slot_limit_key treat it as an
--    ordinary member too. internal.lift_frontend_account_restriction frees a
--    number that was released while another ban still covered it.
-- 9. internal.phone_number_banned, internal.phone_number_banned_for,
--    internal.assess_identity_upload and internal.same_identity also read the
--    new tables.
-- 10. internal.member_second_step: an account with an open approval needs its
--    authenticator app. internal.profile_guard: its name cannot be changed.
-- 11. internal.enter_partner_code and internal.payment_delivery_commission: for
--    an account with an approval a partner who shares its phone or email, or is
--    linked to the staff of that approval, gets nothing, and there is no commission without an accepted ID review.
--
-- ORDER: after 20261231141500_posting_route_slots.sql; apply first, then merge.
-- The live website works with it unchanged.
-- It refuses with 55000 unless every function it replaces, and those listed that
-- it calls, has its
-- reviewed body, owner, security mode, volatility, search path and grants and
-- nothing new is present, or all of this update is, unchanged. The first run
-- also refuses when an approval exists or a route is open. So it may be run
-- again, but never over a later change.
-- Read-only preflight: ../preflight/20261231203000_posting_route_blocks.check.sql.
-- Rollback: ../rollback/20261231203000_posting_route_blocks.down.sql.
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
      raise exception 'posting route blocks precondition: the settings or grants of % were changed',fn.signature using errcode='55000';
    end if;
    execute format('alter function %s called on null input',fn.signature);
  end loop;
  for fn in select * from (values
      ('internal.same_identity(uuid,uuid)','535e5c87d944edd45bd2b3dce28f98b6','f61e4ce92737768230a6b80268b80f2d',false,'','s'),
      ('internal.assess_identity_upload(uuid,text,text,text)','ec8355fe3797a0ecdc58a0d8494c1cb5','adb182d0629314c7fe7e08e98d2383f2',true,'service_role','s'),
      ('internal.slot_limit_key(uuid)','1c6f86c48a2aee77dd7a830c9edba7d2','f22161828e96525602a1785136a59838',false,'','v'),
      ('internal.lift_frontend_account_restriction(uuid,integer,text)','6cf9c2c147cf3d684583866c9c81a33a','5f61d8be09e3ddf4453d358c51437761',true,'authenticated','v'),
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
      ('internal.finish_posting_route_lift(uuid)',null::text,'041a0f13302984509b9e8a169323490b',false,'','v'),
      ('internal.propose_posting_route_block_release(uuid,text)',null::text,'2671df9edae9034cd464543576afa27a',false,'','v'),
      ('internal.review_posting_route_block_release(uuid,timestamp with time zone,boolean)',null::text,'6f613a6ea35d949e49c6fffe5a0723ae',false,'','v'),
      ('internal.posting_route_permission_guard()',null::text,'e938fc7203fa361d289505b977a2f03e',false,'','v'),
      ('internal.posting_route_identity_guard()',null::text,'180515d705c16eaeef80365c00b4f466',false,'','v'),
      ('internal.posting_route_fact_guard()',null::text,'1a2f4306723bf8ef19216525a014f909',false,'','v'),
      ('internal.posting_route_phone_guard()',null::text,'e8e9814e10fb3c12deea6beaf35f5682',false,'','v'),
      ('internal.posting_route_id_refused()',null::text,'f663fb83290f458d4d5361cf9ff8f6a2',false,'','v'),
      ('internal.posting_route_ban_effect()',null::text,'8bb033bfdf824ce4a306f77203b347eb',false,'','v')
    ) v(signature,reviewed,applied,definer,member,volatility) loop
    select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p where p.oid=to_regprocedure(fn.signature);
    waiting:=waiting and body is not distinct from fn.reviewed;
    done:=done and body is not distinct from fn.applied;
    if body is distinct from fn.reviewed and body is distinct from fn.applied then
      raise exception 'posting route blocks precondition: % is not the reviewed body (%)',fn.signature,coalesce(body,'missing') using errcode='55000';
    end if;
    -- "create or replace" and the grants below would put these back silently.
    if body is not null and (not exists(select 1 from pg_proc p where p.oid=to_regprocedure(fn.signature)
        and pg_get_userbyid(p.proowner)='postgres' and p.prosecdef=fn.definer and not p.proisstrict
        and p.provolatile=fn.volatility::"char" and p.proconfig=array['search_path=pg_catalog'])
      or exists(select 1 from (values('anon'),('authenticated'),('service_role')) r(role)
        where has_function_privilege(r.role,to_regprocedure(fn.signature),'execute') <> (fn.member=r.role)
          or has_function_privilege(r.role,to_regprocedure(fn.signature),'execute with grant option'))) then
      raise exception 'posting route blocks precondition: the settings or grants of % were changed',fn.signature using errcode='55000';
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
  if waiting then
    if tables is not null then
      raise exception 'posting route blocks precondition: a table or trigger of this update already exists' using errcode='55000'; end if;
    if exists(select 1 from private.posting_route_permissions) or exists(select 1 from private.posting_route_settings s where s.mode<>'off') then
      raise exception 'posting route blocks precondition: an approval exists or a route is open' using errcode='55000'; end if;
  elsif not done or tables is distinct from 'dc39360b1a6ca027f8485bdb7bfbf74e' then
    raise exception 'posting route blocks precondition: only part of this update is present, or it was changed (%)',coalesce(tables,'missing') using errcode='55000';
  end if;
end$$;

create table if not exists private.posting_route_identities (
  permission_id uuid primary key references private.posting_route_permissions(id) on delete restrict,
  owner_id uuid not null references auth.users(id) on delete restrict,
  identity_hmac text not null constraint posting_route_identities_hmac_check check (identity_hmac ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'),
  confirmed_name text not null constraint posting_route_identities_name_check check (
    confirmed_name=btrim(confirmed_name) and char_length(confirmed_name) between 2 and 200 and confirmed_name !~ '[[:cntrl:]]'),
  recorded_at timestamptz not null default statement_timestamp(),
  corrected_at timestamptz
);
create index if not exists posting_route_identities_owner_idx on private.posting_route_identities(owner_id);
create index if not exists posting_route_identities_hmac_idx on private.posting_route_identities(identity_hmac);
comment on table private.posting_route_identities is 'Posting routes: the person confirmed for a shop approval, as a one-way fingerprint and a name. Never an accepted ID review and never shown. corrected_at: staff found that it was another person; it counts nowhere any more.';

create table if not exists private.posting_route_blocks (
  id uuid primary key default gen_random_uuid(),
  kind text not null constraint posting_route_blocks_kind_check check (kind in ('identity','phone','registration_number','email_domain','address')),
  value text not null constraint posting_route_blocks_value_check check (char_length(value) between 3 and 400),
  owner_id uuid references auth.users(id) on delete set null,
  restriction_id uuid references private.frontend_account_restrictions(id) on delete set null,
  blocked_at timestamptz not null,
  retain_until timestamptz not null,
  lifted_at timestamptz,
  lifted_by uuid references auth.users(id) on delete set null,
  release_reason text constraint posting_route_blocks_reason_check check (char_length(release_reason) between 5 and 500),
  release_proposed_by uuid references auth.users(id) on delete set null,
  release_proposed_at timestamptz,
  released_by uuid references auth.users(id) on delete set null,
  released_at timestamptz,
  constraint posting_route_blocks_source_key unique (restriction_id,kind,value),
  constraint posting_route_blocks_term_check check (retain_until=blocked_at+interval '5 years'),
  constraint posting_route_blocks_release_check check ((release_proposed_at is null)=(release_reason is null)
    and (released_at is null or release_proposed_at is not null))
);
create index if not exists posting_route_blocks_value_idx on private.posting_route_blocks(kind,value);
create index if not exists posting_route_blocks_owner_idx on private.posting_route_blocks(owner_id);
create index if not exists posting_route_blocks_lifted_by_idx on private.posting_route_blocks(lifted_by) where lifted_by is not null;
create index if not exists posting_route_blocks_proposed_by_idx on private.posting_route_blocks(release_proposed_by) where release_proposed_by is not null;
create index if not exists posting_route_blocks_released_by_idx on private.posting_route_blocks(released_by) where released_by is not null;
comment on table private.posting_route_blocks is 'Posting routes: details checked for an approval of a banned account. An address and an email domain are flags for staff only. Separate from private.banned_identities.';

create table if not exists private.posting_route_id_holds (
  id uuid primary key default gen_random_uuid(),
  owner_id uuid not null references auth.users(id) on delete restrict,
  source text not null constraint posting_route_id_holds_source_check check (source in ('refused','returned')),
  source_id uuid not null,
  held_at timestamptz not null default clock_timestamp(),
  cleared_by uuid references auth.users(id) on delete restrict,
  cleared_at timestamptz,
  clear_reason text constraint posting_route_id_holds_reason_check check (char_length(clear_reason) between 5 and 500),
  constraint posting_route_id_holds_source_key unique (source,source_id),
  constraint posting_route_id_holds_clear_check check ((cleared_at is null)=(clear_reason is null) and (cleared_at is null)=(cleared_by is null))
);
create index if not exists posting_route_id_holds_owner_idx on private.posting_route_id_holds(owner_id);
create index if not exists posting_route_id_holds_cleared_by_idx on private.posting_route_id_holds(cleared_by) where cleared_by is not null;
comment on table private.posting_route_id_holds is 'Posting routes: an ID check that was refused or returned, until staff clear it. Without its reason.';

create table if not exists private.posting_route_staff_answers (
  id uuid primary key default gen_random_uuid(),
  staff_id uuid not null references auth.users(id) on delete restrict,
  owner_id uuid not null references auth.users(id) on delete restrict,
  independent boolean not null,
  answered_at timestamptz not null default clock_timestamp(),
  constraint posting_route_staff_answers_people_check check (staff_id<>owner_id)
);
create index if not exists posting_route_staff_answers_pair_idx on private.posting_route_staff_answers(staff_id,owner_id,answered_at desc);
create index if not exists posting_route_staff_answers_owner_idx on private.posting_route_staff_answers(owner_id);
create or replace trigger posting_route_staff_answers_append_only before delete or update on private.posting_route_staff_answers
  for each row execute function internal.append_only_guard();
create or replace trigger posting_route_staff_answers_no_truncate before truncate on private.posting_route_staff_answers
  for each statement execute function internal.append_only_guard();
comment on table private.posting_route_staff_answers is 'Posting routes: append-only answers of staff that they are independent of an account.';

alter table private.posting_route_identities owner to postgres;
alter table private.posting_route_identities enable row level security;
revoke all on private.posting_route_identities from public, anon, authenticated, service_role;
alter table private.posting_route_blocks owner to postgres;
alter table private.posting_route_blocks enable row level security;
revoke all on private.posting_route_blocks from public, anon, authenticated, service_role;
alter table private.posting_route_id_holds owner to postgres;
alter table private.posting_route_id_holds enable row level security;
revoke all on private.posting_route_id_holds from public, anon, authenticated, service_role;
alter table private.posting_route_staff_answers owner to postgres;
alter table private.posting_route_staff_answers enable row level security;
revoke all on private.posting_route_staff_answers from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.posting_route_blocked(p_kind text, p_value text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  -- A running block on one confirmed value. Flags never block.
  select exists(select 1 from private.posting_route_blocks b
    where b.kind=p_kind and b.value=p_value and b.kind not in ('address','email_domain')
      and b.lifted_at is null and b.released_at is null and b.retain_until>clock_timestamp());
$function$;
alter function internal.posting_route_blocked(text,text) owner to postgres;
revoke all on function internal.posting_route_blocked(text,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.public_email_domain(p_domain text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
  -- Well-known mail providers open to everyone: their domain says nothing about
  -- a company. Never complete, so a domain is a flag for staff, never a block.
  select coalesce(lower(p_domain) ~ ('(^|[.])(gmail[.]com|googlemail[.]com|yahoo[.]com|yahoo[.]co[.](za|uk|in)|ymail[.]com|rocketmail[.]com'
    '|outlook[.]com|hotmail[.](com|co[.](za|uk))|live[.](com|co[.]za)|msn[.]com|icloud[.]com|me[.]com|mac[.]com|aol[.]com'
    '|proton[.]me|protonmail[.]com|pm[.]me|gmx[.](com|net|de)|mail[.]com|zoho[.]com|zohomail[.]com|yandex[.](com|ru)|mail[.]ru'
    '|tutanota[.]com|tuta[.](com|io)|fastmail[.]com|hushmail[.]com|webmail[.]co[.]za|vodamail[.]co[.]za|mtnloaded[.]co[.]za'
    '|mweb[.]co[.]za|telkomsa[.]net|iafrica[.]com|absamail[.]co[.]za|lantic[.]net|icon[.]co[.]za)$'),false);
$function$;
alter function internal.public_email_domain(text) owner to postgres;
revoke all on function internal.public_email_domain(text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.posting_route_identity_clash(p_owner uuid, p_identity_hmac text)
 RETURNS text
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  -- Why a fingerprint cannot be accepted for an account because of the posting
  -- routes: blocked, confirmed for another account's open approval, or another
  -- person than the one confirmed for this account's own open approval.
  select case
    when internal.posting_route_blocked('identity',p_identity_hmac) then 'blocked'
    when exists(select 1 from private.posting_route_identities i join private.posting_route_permissions r on r.id=i.permission_id
      where i.identity_hmac=p_identity_hmac and i.owner_id<>p_owner and r.ended_at is null) then 'duplicate'
    when exists(select 1 from private.posting_route_identities i join private.posting_route_permissions r on r.id=i.permission_id
      where i.owner_id=p_owner and i.identity_hmac<>p_identity_hmac and r.ended_at is null) then 'other_person' end;
$function$;
alter function internal.posting_route_identity_clash(uuid,text) owner to postgres;
revoke all on function internal.posting_route_identity_clash(uuid,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.posting_route_related(p_one uuid, p_other uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  -- One person, or two accounts with a phone number (checked now or before) or
  -- a sign-in email in common. A tag after "+" and the dots of a Gmail address
  -- make no other mailbox.
  with contacts as (
    select p.owner_id as id,'phone' as kind,p.phone as value from private.verification_phone_proofs p where p.owner_id in (p_one,p_other)
    union select r.owner_id,'phone',r.phone from private.posting_route_permissions r where r.owner_id in (p_one,p_other)
    union select m.id,'email',case when m.host in ('gmail.com','googlemail.com') then replace(m.name,'.','')||'@gmail.com' else m.name||'@'||m.host end
      from (select a.id,split_part(split_part(lower(a.mail),'@',1),'+',1) as name,split_part(lower(a.mail),'@',2) as host
        from (select u.id,u.email::text as mail from auth.users u where u.id in (p_one,p_other)
          union select r.owner_id,r.sign_in_email from private.posting_route_permissions r where r.owner_id in (p_one,p_other)) a
        where a.mail is not null) m
  )
  select internal.same_identity(p_one,p_other)
    or exists(select 1 from contacts a join contacts b on b.kind=a.kind and b.value=a.value where a.id=p_one and b.id=p_other);
$function$;
alter function internal.posting_route_related(uuid,uuid) owner to postgres;
revoke all on function internal.posting_route_related(uuid,uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.posting_route_partner_conflict(p_partner uuid, p_owner uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  -- The partner is the account itself, shares a phone or email with it, or is
  -- linked to a staff member who worked on one of its approvals.
  select internal.posting_route_related(p_partner,p_owner)
    or exists(select 1 from private.posting_route_permissions r where r.owner_id=p_owner
      and (internal.posting_route_related(p_partner,r.gathered_by) or internal.posting_route_related(p_partner,r.approved_by)));
$function$;
alter function internal.posting_route_partner_conflict(uuid,uuid) owner to postgres;
revoke all on function internal.posting_route_partner_conflict(uuid,uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.assert_posting_route_staff(p_staff uuid, p_owner uuid, p_capability text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  -- Staff act on a posting route only with a current role, a current accepted ID
  -- review of their own, their answer that they are independent of the account,
  -- and nothing that links them to it. Single-administrator mode changes none
  -- of this. One neutral refusal.
  if p_staff is null or p_owner is null
    or not exists(select 1 from private.staff_roles s join private.staff_capabilities c on c.role=s.role and c.capability=p_capability
      where s.user_id=p_staff and s.revoked_at is null)
    or internal.current_verified_identity(p_staff) is null
    or internal.posting_route_related(p_staff,p_owner)
    or not coalesce((select a.independent from private.posting_route_staff_answers a
      where a.staff_id=p_staff and a.owner_id=p_owner order by a.answered_at desc,a.id desc limit 1),false) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  perform internal.assert_staff_not_referrer(p_staff,p_owner);
  if exists(select 1 from private.account_acquisitions a join private.partners p on p.id=a.partner_id
      where a.account_id=p_owner and internal.posting_route_related(p.account_id,p_staff)) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
end;
$function$;
alter function internal.assert_posting_route_staff(uuid,uuid,text) owner to postgres;
revoke all on function internal.assert_posting_route_staff(uuid,uuid,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.record_posting_route_staff_answer(p_owner uuid, p_independent boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:review');
begin
  -- "This is not me, not family, and they do not pay me."
  if p_owner is null or p_independent is null or actor=p_owner then
    raise exception 'an answer about another account is required' using errcode='22023'; end if;
  insert into private.posting_route_staff_answers(staff_id,owner_id,independent) values(actor,p_owner,p_independent);
  return jsonb_build_object('owner_id',p_owner,'independent',p_independent);
end;
$function$;
alter function internal.record_posting_route_staff_answer(uuid,boolean) owner to postgres;
revoke all on function internal.record_posting_route_staff_answer(uuid,boolean) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.record_posting_route_id_holds(p_owner uuid)
 RETURNS void
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  -- A refused or returned ID check without an accepted one since holds an
  -- approval until staff clear it. Kept here, without its reason, because the
  -- check itself is deleted after 7 days.
  insert into private.posting_route_id_holds(owner_id,source,source_id)
  select s.owner_id,s.source,s.id from (
    select k.owner_id,'refused' as source,k.id from private.identity_checks k where k.owner_id=p_owner and k.status='declined'
    union all
    select c.subject_id,'returned',v.id from private.verification_return_requests v
      join private.evidence_cases c on c.id=v.case_id and c.kind='kyc' where c.subject_id=p_owner) s
  where not exists(select 1 from private.accepted_identity_facts f where f.owner_id=p_owner and f.revoked_at is null)
  on conflict(source,source_id) do nothing;
$function$;
alter function internal.record_posting_route_id_holds(uuid) owner to postgres;
revoke all on function internal.record_posting_route_id_holds(uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.clear_posting_route_id_holds(p_owner uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('account:restore'); note text; cleared integer;
begin
  note:=internal.retention_reason(p_reason);
  perform internal.lock_evidence_subject(p_owner);
  actor:=internal.staff_actor('account:restore');
  perform internal.assert_posting_route_staff(actor,p_owner,'account:restore');
  perform internal.record_posting_route_id_holds(p_owner);
  -- An ID that is banned or blocked is not cleared here: lift that first.
  if exists(select 1 from private.verification_identity_submissions s where s.owner_id=p_owner
      and (internal.posting_route_blocked('identity',s.identity_hmac) or exists(select 1 from private.banned_identities b
        where b.identity_hmac=s.identity_hmac and b.retain_until>clock_timestamp()))) then
    raise exception 'this cannot be cleared' using errcode='PT409',detail='posting_route_not_clear'; end if;
  update private.posting_route_id_holds h set cleared_by=actor,cleared_at=clock_timestamp(),clear_reason=note
    where h.owner_id=p_owner and h.cleared_at is null;
  get diagnostics cleared=row_count;
  return jsonb_build_object('owner_id',p_owner,'cleared',cleared);
end;
$function$;
alter function internal.clear_posting_route_id_holds(uuid,text) owner to postgres;
revoke all on function internal.clear_posting_route_id_holds(uuid,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.posting_route_held(p_permission uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  -- What stops an approval without ending it: a refused ID check that staff did
  -- not clear, or a ban or block on a detail that was checked for it.
  select exists(select 1 from private.posting_route_permissions r where r.id=p_permission and (
    exists(select 1 from private.posting_route_id_holds h where h.owner_id=r.owner_id and h.cleared_at is null)
    or internal.phone_number_banned(r.phone)
    or internal.posting_route_blocked('registration_number',r.registration_number)
    or exists(select 1 from private.posting_route_identities i where i.permission_id=r.id
      and (internal.posting_route_blocked('identity',i.identity_hmac) or exists(select 1 from private.banned_identities b
        where b.identity_hmac=i.identity_hmac and b.retain_until>clock_timestamp())))));
$function$;
alter function internal.posting_route_held(uuid) owner to postgres;
revoke all on function internal.posting_route_held(uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.free_posting_route_phone(p_owner uuid, p_phone text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  -- As with the release of a banned number: once two staff members released it
  -- and no block or ban of it runs, the proof of the account that is still
  -- banned ends, so that whoever holds the number now can prove it.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone-release:'||p_phone,2702));
  if not internal.phone_number_banned(p_phone)
    and not exists(select 1 from private.current_account_access a where a.id=p_owner)
    and exists(select 1 from private.posting_route_blocks b where b.owner_id=p_owner and b.kind='phone' and b.value=p_phone
      and b.released_at is not null and b.lifted_at is null) then
    update private.verification_phone_proofs p set revoked_at=clock_timestamp()
      where p.owner_id=p_owner and p.phone=p_phone and p.revoked_at is null; end if;
end;
$function$;
alter function internal.free_posting_route_phone(uuid,text) owner to postgres;
revoke all on function internal.free_posting_route_phone(uuid,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.finish_posting_route_lift(p_restriction uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare x private.frontend_account_restrictions; v record;
begin
  -- The end of the lifting of a ban, after its ID ban is gone: a number released
  -- under another ban that still runs becomes free. Last, after every wait: who
  -- lifted it may still do so.
  select r.* into x from private.frontend_account_restrictions r where r.id=p_restriction and r.lifted_at is not null;
  for v in select distinct b.value from private.posting_route_blocks b where b.owner_id=x.account_id and b.kind='phone'
      and b.released_at is not null and b.lifted_at is null order by 1 loop
    perform internal.free_posting_route_phone(x.account_id,v.value);
  end loop;
  if exists(select 1 from private.posting_route_blocks b where b.restriction_id=x.id) then
    perform internal.assert_posting_route_staff(x.lifted_by,x.account_id,'account:restore'); end if;
end;
$function$;
alter function internal.finish_posting_route_lift(uuid) owner to postgres;
revoke all on function internal.finish_posting_route_lift(uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.propose_posting_route_block_release(p_block uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('account:restore'); note text; subject uuid; b private.posting_route_blocks; now_at timestamptz;
begin
  note:=internal.retention_reason(p_reason);
  -- The account first, as the lifting of a ban does.
  select x.owner_id into subject from private.posting_route_blocks x where x.id=p_block;
  if subject is not null then perform internal.lock_evidence_subject(subject); end if;
  select x.* into b from private.posting_route_blocks x where x.id=p_block for update;
  actor:=internal.staff_actor('account:restore'); now_at:=clock_timestamp();
  if b.id is null or b.kind in ('address','email_domain') or b.lifted_at is not null or b.released_at is not null or b.retain_until<=now_at then
    raise exception 'block unavailable' using errcode='PT409',detail='posting_route_block_changed'; end if;
  perform internal.assert_posting_route_staff(actor,b.owner_id,'account:restore');
  -- A wrongly confirmed person: end that approval first.
  if b.kind='identity' and exists(select 1 from private.posting_route_identities i join private.posting_route_permissions r on r.id=i.permission_id
      where i.owner_id=b.owner_id and i.identity_hmac=b.value and r.ended_at is null) then
    raise exception 'end the approval first' using errcode='PT409',detail='posting_route_block_changed'; end if;
  if b.release_proposed_at>now_at-interval '7 days' then
    raise exception 'a release is already waiting' using errcode='PT409',detail='posting_route_block_changed'; end if;
  update private.posting_route_blocks set release_proposed_by=actor,release_proposed_at=now_at,release_reason=note where id=b.id;
  return jsonb_build_object('block_id',b.id,'status','proposed','proposed_at',now_at);
end;
$function$;
alter function internal.propose_posting_route_block_release(uuid,text) owner to postgres;
revoke all on function internal.propose_posting_route_block_release(uuid,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.review_posting_route_block_release(p_block uuid, p_proposed_at timestamptz, p_approve boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('account:restore'); subject uuid; b private.posting_route_blocks; now_at timestamptz;
begin
  if p_approve is null then raise exception 'decision required' using errcode='22023'; end if;
  -- The account first, as the lifting of a ban does.
  select x.owner_id into subject from private.posting_route_blocks x where x.id=p_block;
  if subject is not null then perform internal.lock_evidence_subject(subject); end if;
  select x.* into b from private.posting_route_blocks x where x.id=p_block for update;
  if b.kind='phone' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone-release:'||b.value,2702));
  elsif b.kind='identity' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(b.value,2701)); end if;
  actor:=internal.staff_actor('account:restore'); now_at:=clock_timestamp();
  if b.id is null or b.lifted_at is not null or b.released_at is not null or b.retain_until<=now_at
    or b.release_proposed_at is distinct from p_proposed_at or b.release_proposed_at is null
    or b.release_proposed_at<=now_at-interval '7 days' then
    raise exception 'release request expired or changed' using errcode='PT409',detail='posting_route_block_changed'; end if;
  perform internal.assert_posting_route_staff(actor,b.owner_id,'account:restore');
  if not p_approve then
    update private.posting_route_blocks set release_proposed_by=null,release_proposed_at=null,release_reason=null where id=b.id;
    return jsonb_build_object('block_id',b.id,'status','rejected');
  end if;
  -- Two different people, and the first one may still do this.
  if b.release_proposed_by is null or internal.posting_route_related(actor,b.release_proposed_by) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  perform internal.assert_posting_route_staff(b.release_proposed_by,b.owner_id,'account:restore');
  -- A wrongly confirmed person: end that approval first.
  if b.kind='identity' and exists(select 1 from private.posting_route_identities i join private.posting_route_permissions r on r.id=i.permission_id
      where i.owner_id=b.owner_id and i.identity_hmac=b.value and r.ended_at is null) then
    raise exception 'end the approval first' using errcode='PT409',detail='posting_route_block_changed'; end if;
  update private.posting_route_blocks set released_by=actor,released_at=now_at where id=b.id;
  if b.kind='phone' then perform internal.free_posting_route_phone(b.owner_id,b.value); end if;
  -- The ban stands, so the person was wrong: that link counts nowhere any more.
  if b.kind='identity' then
    update private.posting_route_identities i set corrected_at=now_at
      where i.owner_id=b.owner_id and i.identity_hmac=b.value and i.corrected_at is null; end if;
  return jsonb_build_object('block_id',b.id,'status','released','still_blocked',
    internal.posting_route_blocked(b.kind,b.value) or (b.kind='phone' and internal.phone_number_banned(b.value))
      or (b.kind='identity' and exists(select 1 from private.banned_identities x where x.identity_hmac=b.value and x.retain_until>now_at)));
end;
$function$;
alter function internal.review_posting_route_block_release(uuid,timestamp with time zone,boolean) owner to postgres;
revoke all on function internal.review_posting_route_block_release(uuid,timestamp with time zone,boolean) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.posting_route_permission_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
-- address_key is generated after this trigger.
declare life constant text[]:=array['expires_at','paused_at','pause_reason','stopped_at','stop_reason','ended_at','end_reason','address_key'];
begin
  if tg_op='UPDATE' then
    -- Only a pause, a stop, the end or an earlier expiry may be recorded. Any
    -- other change, and a longer term, is a new approval.
    if (to_jsonb(new)-life) is distinct from (to_jsonb(old)-life) or new.expires_at>old.expires_at then
      raise exception 'an approval is not changed' using errcode='23514'; end if;
    if old.ended_at is not null and (to_jsonb(new)-'address_key'::text) is distinct from (to_jsonb(old)-'address_key'::text) then
      raise exception 'an ended approval stays ended' using errcode='23514'; end if;
    if old.stopped_at is not null and (new.stopped_at,new.stop_reason) is distinct from (old.stopped_at,old.stop_reason) then
      raise exception 'a stop is not undone here' using errcode='23514'; end if;
    return new;
  end if;
  perform internal.lock_evidence_subject(new.owner_id);
  -- No change of name while this is being given.
  perform 1 from private.profiles p where p.account_id=new.owner_id for update;
  -- Two people: the one who gathered never approves, also not as another
  -- account of the same person.
  perform internal.assert_posting_route_staff(new.gathered_by,new.owner_id,'posting_route:review');
  perform internal.assert_posting_route_staff(new.approved_by,new.owner_id,'posting_route:decide');
  if internal.posting_route_related(new.gathered_by,new.approved_by) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  if not exists(select 1 from auth.mfa_factors f where f.user_id=new.owner_id and f.factor_type='totp' and f.status='verified') then
    raise exception 'the account has no second sign-in step yet' using errcode='PT409',detail='posting_route_second_step'; end if;
  if internal.public_email_domain(split_part(new.sign_in_email,'@',2)) then
    raise exception 'a company email address is required' using errcode='PT409',detail='posting_route_company_email'; end if;
  perform internal.record_posting_route_id_holds(new.owner_id);
  -- A banned, suspended or closed account gets none: its ban recorded no blocks.
  if not exists(select 1 from private.current_account_access a where a.id=new.owner_id)
    or exists(select 1 from private.posting_route_id_holds h where h.owner_id=new.owner_id and h.cleared_at is null)
    or internal.phone_number_banned_for(new.owner_id,new.phone)
    or internal.posting_route_blocked('registration_number',new.registration_number)
    -- Only the phone number the owner proves now, and the company mailbox the
    -- owner signs in with: a ban may block what stands here.
    or not exists(select 1 from private.verification_phone_proofs p where p.owner_id=new.owner_id and p.revoked_at is null and p.phone=new.phone)
    or exists(select 1 from private.accepted_identity_facts f where f.owner_id=new.owner_id and f.revoked_at is null)
    or (new.route='company' and not exists(select 1 from auth.users u where u.id=new.owner_id
      and u.email_confirmed_at is not null and lower(u.email)=new.sign_in_email)) then
    raise exception 'this approval cannot be given' using errcode='PT409',detail='posting_route_not_clear'; end if;
  return new;
end;
$function$;
alter function internal.posting_route_permission_guard() owner to postgres;
revoke all on function internal.posting_route_permission_guard() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.posting_route_identity_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if tg_op='UPDATE' then
    -- Only the release of its block by two staff members, after the approval.
    if old.corrected_at is null and new.corrected_at is not null and (to_jsonb(new)-'corrected_at')=(to_jsonb(old)-'corrected_at')
      and exists(select 1 from private.posting_route_permissions r where r.id=new.permission_id and r.ended_at is not null)
      and exists(select 1 from private.posting_route_blocks b where b.owner_id=new.owner_id and b.kind='identity'
        and b.value=new.identity_hmac and b.released_at=new.corrected_at and b.released_at>=new.recorded_at
        and b.lifted_at is null) then return new; end if;
    raise exception 'a confirmed identity cannot be changed' using errcode='23514'; end if;
  if new.corrected_at is not null or not exists(select 1 from private.posting_route_permissions r where r.id=new.permission_id and r.owner_id=new.owner_id
      and r.route='shop_visit' and r.ended_at is null) then
    raise exception 'an open shop approval of this account is required' using errcode='23514'; end if;
  -- After a ban nothing is confirmed any more: the ban could not block it. Bans
  -- are approved under this same lock.
  perform internal.lock_evidence_subject(new.owner_id);
  if not exists(select 1 from private.current_account_access a where a.id=new.owner_id) then
    raise exception 'this approval cannot be given' using errcode='PT409',detail='posting_route_not_clear'; end if;
  -- The two staff members were compared before this person was known.
  if exists(select 1 from private.posting_route_permissions r where r.id=new.permission_id and (
      exists(select 1 from private.accepted_identity_facts f where f.identity_hmac=new.identity_hmac and f.owner_id in (r.gathered_by,r.approved_by))
      or exists(select 1 from private.posting_route_identities i where i.identity_hmac=new.identity_hmac and i.corrected_at is null and i.owner_id in (r.gathered_by,r.approved_by)))) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  -- The lock of both ID acceptances, so the same person is never accepted twice.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.identity_hmac,2701));
  -- Again after the wait: both may still do this.
  perform internal.assert_posting_route_staff(r.gathered_by,r.owner_id,'posting_route:review'),
    internal.assert_posting_route_staff(r.approved_by,r.owner_id,'posting_route:decide')
    from private.posting_route_permissions r where r.id=new.permission_id;
  if exists(select 1 from private.posting_route_permissions r where r.id=new.permission_id
      and internal.posting_route_related(r.gathered_by,r.approved_by)) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  if internal.posting_route_identity_clash(new.owner_id,new.identity_hmac) is not null
    or exists(select 1 from private.banned_identities b where b.identity_hmac=new.identity_hmac and b.retain_until>clock_timestamp())
    or exists(select 1 from private.accepted_identity_facts f where f.revoked_at is null
      and (f.identity_hmac=new.identity_hmac)<>(f.owner_id=new.owner_id)) then
    raise exception 'this approval cannot be given' using errcode='PT409',detail='posting_route_not_clear'; end if;
  return new;
end;
$function$;
alter function internal.posting_route_identity_guard() owner to postgres;
revoke all on function internal.posting_route_identity_guard() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.posting_route_fact_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if new.revoked_at is not null then return new; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.identity_hmac,2701));
  if internal.posting_route_identity_clash(new.owner_id,new.identity_hmac) is not null then
    raise exception 'identity cannot be accepted' using errcode='42501'; end if;
  return new;
end;
$function$;
alter function internal.posting_route_fact_guard() owner to postgres;
revoke all on function internal.posting_route_fact_guard() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.posting_route_phone_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  -- One order with a ban and a release of the same number: the command read the
  -- blocks before this lock.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone-release:'||new.phone,2702));
  if internal.posting_route_blocked('phone',new.phone) then
    raise exception 'phone number unavailable' using errcode='PT409',detail='phone_banned'; end if;
  return new;
end;
$function$;
alter function internal.posting_route_phone_guard() owner to postgres;
revoke all on function internal.posting_route_phone_guard() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.posting_route_id_refused()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare subject uuid;
begin
  if tg_table_name='identity_checks' then subject:=new.owner_id;
  else select c.subject_id into subject from private.evidence_cases c where c.id=new.case_id; end if;
  if exists(select 1 from private.posting_route_permissions r where r.owner_id=subject and r.ended_at is null) then
    perform internal.record_posting_route_id_holds(subject); end if;
  return null;
end;
$function$;
alter function internal.posting_route_id_refused() owner to postgres;
revoke all on function internal.posting_route_id_refused() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.posting_route_ban_effect()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare v record;
begin
  if tg_op='UPDATE' then
    if not exists(select 1 from private.posting_route_blocks b where b.restriction_id=new.id and b.lifted_at is null) then return null; end if;
    -- Lifting the ban lifts its blocks: only by staff who could release them.
    perform internal.assert_posting_route_staff(new.lifted_by,new.account_id,'account:restore');
    update private.posting_route_blocks b set lifted_at=new.lifted_at,lifted_by=new.lifted_by
      where b.restriction_id=new.id and b.lifted_at is null;
    return null;
  end if;
  if not exists(select 1 from private.posting_route_permissions r where r.owner_id=new.account_id) then return null; end if;
  -- Every fingerprint first, in one order, with those the ban of an accepted ID
  -- locks after this; then the numbers, so that nobody proves one meanwhile.
  for v in select distinct x.value from (select i.identity_hmac as value from private.posting_route_identities i where i.owner_id=new.account_id
      union all select f.identity_hmac from private.accepted_identity_facts f where f.owner_id=new.account_id) x order by 1 loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v.value,2701));
  end loop;
  for v in select r.phone as value from private.posting_route_permissions r where r.owner_id=new.account_id
      union select h.phone from private.verification_phone_proofs h where h.owner_id=new.account_id order by 1 loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone-release:'||v.value,2702));
  end loop;
  -- Only what was checked for an approval of the banned account, and phone
  -- numbers it proved by code. A number another person proves now stays free.
  -- The address and the email domain are flags for staff and block nobody.
  for v in
    select 'identity' as kind,i.identity_hmac as value from private.posting_route_identities i where i.owner_id=new.account_id and i.corrected_at is null
    union select 'phone',p.phone from (
        select r.phone from private.posting_route_permissions r where r.owner_id=new.account_id
        union select h.phone from private.verification_phone_proofs h where h.owner_id=new.account_id) p
      where not exists(select 1 from private.verification_phone_proofs o where o.phone=p.phone and o.revoked_at is null
        and not internal.same_identity(o.owner_id,new.account_id))
    union select 'registration_number',r.registration_number from private.posting_route_permissions r
      where r.owner_id=new.account_id and r.registration_number is not null
    union select 'email_domain',split_part(r.sign_in_email,'@',2) from private.posting_route_permissions r
      where r.owner_id=new.account_id and r.sign_in_email is not null
        and not internal.public_email_domain(split_part(r.sign_in_email,'@',2))
    union select 'address',r.city_id||' '||r.address_key from private.posting_route_permissions r
      where r.owner_id=new.account_id and r.address_key is not null
    order by 1,2
  loop
    insert into private.posting_route_blocks(kind,value,owner_id,restriction_id,blocked_at,retain_until)
      values(v.kind,v.value,new.account_id,new.id,new.starts_at,new.starts_at+interval '5 years')
      on conflict(restriction_id,kind,value) do nothing;
  end loop;
  return null;
end;
$function$;
alter function internal.posting_route_ban_effect() owner to postgres;
revoke all on function internal.posting_route_ban_effect() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.same_identity(p_one uuid, p_other uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select coalesce(p_one = p_other, false)
    or exists(select 1 from private.accepted_identity_facts a
      join private.accepted_identity_facts b on b.identity_hmac=a.identity_hmac
      where a.owner_id=p_one and b.owner_id=p_other)
    -- The person confirmed for a posting route approval counts too.
    or exists(select 1 from private.posting_route_identities a
      where a.owner_id in (p_one,p_other) and a.corrected_at is null and exists(
        select 1 from private.accepted_identity_facts b where b.identity_hmac=a.identity_hmac
          and b.owner_id in (p_one,p_other) and b.owner_id<>a.owner_id
        union all
        select 1 from private.posting_route_identities b where b.identity_hmac=a.identity_hmac and b.corrected_at is null
          and b.owner_id in (p_one,p_other) and b.owner_id<>a.owner_id));
$function$;
alter function internal.same_identity(uuid,uuid) owner to postgres;
revoke all on function internal.same_identity(uuid,uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.assess_identity_upload(p_owner uuid, p_fingerprint text, p_document_sha256 text, p_selfie_sha256 text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare risk integer:=0; blocked boolean; route_clash boolean;
begin
  if p_owner is null or p_fingerprint !~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'
    or p_document_sha256 !~ '^[a-f0-9]{64}$' or p_selfie_sha256 !~ '^[a-f0-9]{64}$' then raise exception 'bounded processing receipt required' using errcode='22023'; end if;
  route_clash:=internal.posting_route_identity_clash(p_owner,p_fingerprint) is not null;
  blocked:=route_clash or exists(select 1 from private.banned_identities b where b.identity_hmac=p_fingerprint and b.retain_until>clock_timestamp())
    or exists(select 1 from private.accepted_identity_facts f where f.owner_id<>p_owner and f.identity_hmac=p_fingerprint and f.revoked_at is null);
  if route_clash or exists(select 1 from private.accepted_identity_facts f where f.owner_id<>p_owner and f.identity_hmac=p_fingerprint and f.revoked_at is null)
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
  -- review; else its posting route approval since its last ID review, the open
  -- one before the last ended one; else the last ID review it had (internal.individual_slot_identity).
  select coalesce(internal.current_verified_identity(p_owner),
    (select r.route_key from private.posting_route_permissions r where r.owner_id=p_owner
        and not exists(select 1 from private.accepted_identity_facts f where f.owner_id=p_owner
          and (f.revoked_at is null or f.revoked_at>=r.granted_at))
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
      -- The released numbers of this account before the rows of the ID ban, as
      -- the release of a banned number does.
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone-release:'||n.value,2702))
        from (select distinct p.value from private.posting_route_blocks p where p.owner_id=x.account_id and p.kind='phone'
          and p.released_at is not null and p.lifted_at is null order by 1) n;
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
  perform internal.finish_posting_route_lift(x.id);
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
  -- accepted ID review, or an account without a posting route approval since its
  -- last one: from then on it is an ordinary member with an ID review
  -- (the ID check decides about those). An approval that does not run now, or
  -- whose route is closed, answers -infinity: nothing may be sold.
  select case when internal.current_verified_identity(p_owner) is null
      and exists(select 1 from private.posting_route_permissions r where r.owner_id=p_owner
        and not exists(select 1 from private.accepted_identity_facts f where f.owner_id=p_owner
          and (f.revoked_at is null or f.revoked_at>=r.granted_at)))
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
    or exists(select 1 from private.posting_route_permissions r where r.owner_id=p_actor and r.ended_at is null)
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
  -- a company) sign-in email are still the ones checked, the person of a shop
  -- is confirmed and nothing holds the approval (internal.posting_route_held). Company posts get no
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
      and (r.route<>'shop_visit' or exists(select 1 from private.posting_route_identities i
        where i.permission_id=r.id and i.owner_id=r.owner_id and i.corrected_at is null))
      -- Nobody in both groups: an ID accepted since ends the use of the approval,
      -- also when that ID ends later.
      and not exists(select 1 from private.accepted_identity_facts f where f.owner_id=r.owner_id
        and (f.revoked_at is null or f.revoked_at>=r.granted_at))
      and not internal.posting_route_held(r.id)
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
    where n.phone=p_phone and n.released_at is null and b.retain_until>clock_timestamp())
    or internal.posting_route_blocked('phone',p_phone);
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
      where n.phone=p_phone and f.owner_id=p_owner and b.retain_until>clock_timestamp())
    -- Released for others, never for the banned account itself.
    or exists(select 1 from private.posting_route_blocks x
      where x.kind='phone' and x.value=p_phone and x.owner_id=p_owner and x.lifted_at is null and x.retain_until>clock_timestamp());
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
  -- A name stays as it was while a posting route approval is open; a name not
  -- given yet may be added, and an accepted ID review sets its own.
  if tg_op='UPDATE' and new.legal_name_fact_id is not distinct from old.legal_name_fact_id
    and ((old.display_name is not null and new.display_name is distinct from old.display_name)
      or (old.legal_first_name is not null and new.legal_first_name is distinct from old.legal_first_name)
      or (old.legal_last_name is not null and new.legal_last_name is distinct from old.legal_last_name))
    and exists(select 1 from private.posting_route_permissions r where r.owner_id=new.account_id and r.ended_at is null) then
    raise exception 'verified name is locked' using errcode='PT409',detail='legal_name_locked'; end if;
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
  -- One after the other with a posting route approval of this account.
  perform internal.lock_evidence_subject(actor);
  actor:=internal.price_draft_actor();
  if not (internal.my_partner_code_box()->>'open')::boolean then
    raise exception 'a partner code can no longer be entered' using errcode='PT409',detail='partner_code_closed'; end if;
  select * into p from private.partners x where x.code=upper(p_code) and x.status='active';
  if not found then raise exception 'partner code not found' using errcode='PT404',detail='partner_code_unknown'; end if;
  if internal.same_identity(p.account_id,actor)
    -- An account with a posting route approval: a shared phone or email counts.
    or (exists(select 1 from private.posting_route_permissions r where r.owner_id=actor)
      and internal.posting_route_partner_conflict(p.account_id,actor)) then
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
  -- An account that has or had a posting route approval: nothing without an
  -- accepted ID review, or when the partner is linked to it or to its approval.
  if exists(select 1 from private.posting_route_permissions r where r.owner_id = pay.owner_id)
    and (internal.current_verified_identity(pay.owner_id) is null
      or internal.posting_route_partner_conflict(partner.account_id, pay.owner_id)) then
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

create or replace trigger posting_route_permission_guard before insert or update on private.posting_route_permissions
  for each row execute function internal.posting_route_permission_guard();
create or replace trigger posting_route_identity_guard before insert or update on private.posting_route_identities
  for each row execute function internal.posting_route_identity_guard();
create or replace trigger posting_route_fact_guard before insert on private.accepted_identity_facts
  for each row execute function internal.posting_route_fact_guard();
create or replace trigger posting_route_phone_guard before insert on private.verification_phone_proofs
  for each row when (new.revoked_at is null) execute function internal.posting_route_phone_guard();
create or replace trigger posting_route_check_refused after update of status on private.identity_checks
  for each row when (new.status='declined' and old.status<>'declined') execute function internal.posting_route_id_refused();
create or replace trigger posting_route_check_returned after insert on private.verification_return_requests
  for each row execute function internal.posting_route_id_refused();
create or replace trigger posting_route_ban after insert on private.frontend_account_restrictions
  for each row when (new.kind='ban' and not new.emergency and new.lifted_at is null) execute function internal.posting_route_ban_effect();
create or replace trigger posting_route_ban_lifted after update of lifted_at on private.frontend_account_restrictions
  for each row when (new.lifted_at is not null and old.lifted_at is null) execute function internal.posting_route_ban_effect();

commit;
