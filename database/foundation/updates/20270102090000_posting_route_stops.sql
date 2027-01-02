-- Posting routes, stopping and clean-up (2 January 2027): how staff stop an
-- approval on a posting route, how two of them restore it, and what happens to
-- its records. Both routes stay off and no other setting can be stored, so
-- nobody's ID check, posts, payments or account closure changes.
--
-- Three new private tables, closed to every API role:
-- 1. private.posting_route_stops: each stop and the two people who restored it.
-- 2. private.posting_route_stop_holds: the posts hidden by a stop.
--    private.posting_route_proposal_events: proposals to restore or release, and refusals.
-- 13 new internal functions without any grant, and 4 triggers:
-- 3. internal.stop_posting_route: one staff member stops an approval at once. Its
--    posts are hidden by the ordinary staff hold. They stay hidden, also when the
--    account passes the ID check later, until two staff members restore them
--    (internal.propose_posting_route_restore, internal.review_posting_route_restore).
-- 4. internal.retention_posting_routes, part of internal.run_retention: an
--    approval that ran out is ended; 12 months after the end the confirmed person
--    and the checked details go, and after 5 years the history. Blocks go at
--    their own end. A legal hold, a fraud hold or an open report stops this.
-- Thirteen replaced bodies; no command, argument, result field of the website or
-- grant changes:
-- 5. internal.release_frontend_content_hold: refuses a post hidden by a stop;
--    its second half is now internal.lift_frontend_content_hold.
--    internal.finish_posting_route_lift: who lifts a ban may release its blocks.
--    internal.retention_staff_records keeps such a hold as long as its stop.
-- 6. internal.close_account_evidence ends an open approval.
--    internal.frontend_privacy_export_data has one more dataset.
-- 7. internal.assess_identity_upload: an ID refused at its upload also holds an
--    approval until staff clear it. Nothing is recorded for an account without an
--    approval while both routes are off. It is no longer marked stable, because
--    it may write; the assessment itself is now internal.identity_upload_assessment.
--    internal.record_posting_route_staff_answer waits for what is being decided.
-- 8. internal.propose_posting_route_block_release and
--    internal.review_posting_route_block_release: also for a block of an erased
--    account. internal.posting_route_permission_guard and
--    internal.posting_route_ban_effect know restored stops and cleared details.
-- The view private.frontend_staff_nonpayment_audit_events also lists what
-- staff did on a posting route.
--
-- ORDER: after 20261231203000_posting_route_blocks.sql; apply first, then merge.
-- The live website works with it unchanged.
-- It refuses with 55000 unless every function it replaces, and those listed that
-- it calls, has its reviewed body, owner, security mode, volatility, search path
-- and grants, and the tables and the view are as reviewed, or all of this update
-- is present, unchanged. The first run also refuses when an approval exists or a
-- route is open. So it may be run again, but never over a later change.
-- Read-only preflight: ../preflight/20270102090000_posting_route_stops.check.sql.
-- Rollback: ../rollback/20270102090000_posting_route_stops.down.sql.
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
      ('internal.posting_route_permission_guard()'),
      ('internal.posting_route_ban_effect()'),
      ('internal.assert_posting_route_staff(uuid,uuid,text)'),
      ('internal.propose_posting_route_block_release(uuid,text)'),
      ('internal.review_posting_route_block_release(uuid,timestamp with time zone,boolean)'),
      ('internal.record_posting_route_staff_answer(uuid,boolean)'),
      ('internal.finish_posting_route_lift(uuid)'),
      ('internal.assess_identity_upload(uuid,text,text,text)'),
      ('internal.release_frontend_content_hold(uuid,integer,text)'),
      ('internal.close_account_evidence(uuid)'),
      ('internal.retention_staff_records(integer)'),
      ('internal.run_retention(integer)'),
      ('internal.frontend_privacy_export_data(uuid)'),
      ('internal.identity_upload_assessment(uuid,text,text,text,timestamp with time zone)'),
      ('internal.posting_route_reason(text)'),
      ('internal.assert_posting_route_block_staff(uuid,uuid)'),
      ('internal.lift_frontend_content_hold(uuid,uuid,text)'),
      ('internal.posting_route_stop_guard()'),
      ('internal.stop_posting_route(uuid,text)'),
      ('internal.propose_posting_route_restore(uuid,text)'),
      ('internal.review_posting_route_restore(uuid,timestamp with time zone,boolean)'),
      ('internal.end_posting_route(uuid,text)'),
      ('internal.posting_route_kept(uuid)'),
      ('internal.posting_route_proposal_event_guard()'),
      ('internal.posting_route_retention_step(text,uuid,uuid)'),
      ('internal.retention_posting_routes(integer)')
    ) v(signature) where to_regprocedure(v.signature) is not null loop
    if (select p.proisstrict from pg_proc p where p.oid=fn.signature) then
      raise exception 'posting route stops precondition: the settings or grants of % were changed',fn.signature using errcode='55000';
    end if;
    execute format('alter function %s called on null input',fn.signature);
  end loop;
  for fn in select * from (values
      ('internal.posting_route_permission_guard()','e938fc7203fa361d289505b977a2f03e','d5276625071e59269d11098f087cc28a',false,'','vv'),
      ('internal.posting_route_ban_effect()','8bb033bfdf824ce4a306f77203b347eb','640f6811e60dbd804feb8ea7f69cde7b',false,'','vv'),
      ('internal.assert_posting_route_staff(uuid,uuid,text)','87dfd121f77b6f13f624519b2cdec11a','13f4c6f1584db8630bf9342f38746aaf',false,'','vv'),
      ('internal.propose_posting_route_block_release(uuid,text)','2671df9edae9034cd464543576afa27a','2a562c3f75996197d67174f1d91dc303',false,'','vv'),
      ('internal.review_posting_route_block_release(uuid,timestamp with time zone,boolean)','6f613a6ea35d949e49c6fffe5a0723ae','cd103d4e1d5613b086fb40a95a203897',false,'','vv'),
      ('internal.record_posting_route_staff_answer(uuid,boolean)','6ddfa0b15816e767ea406f08e946cf54','abafbcdd96261fc09edf1cc45ee052e1',false,'','vv'),
      ('internal.finish_posting_route_lift(uuid)','041a0f13302984509b9e8a169323490b','ae8071e26b64b42fc7c54fdd2f14672a',false,'','vv'),
      ('internal.assess_identity_upload(uuid,text,text,text)','adb182d0629314c7fe7e08e98d2383f2','e2f8a7804f2ee719cafa82ab41913edf',true,'service_role','sv'),
      ('internal.release_frontend_content_hold(uuid,integer,text)','099c9915eee1b29047add1d253953ef2','3429fe16a0e6803c7c0569d4d16150fc',true,'','vv'),
      ('internal.close_account_evidence(uuid)','1b447b3fe8805138814c3cdb0ceb6daa','a9fbef0825c04103752b3a03de07a913',true,'service_role','vv'),
      ('internal.retention_staff_records(integer)','496ec58ab0c97bea017cbbf66a583575','a2be9a96c8b4e9185b57d3f685912c73',true,'','vv'),
      ('internal.run_retention(integer)','dec83be8e04e5283c9c73c50afd88d2a','d723bf1af2c45713feba924693ac28df',true,'service_role','vv'),
      ('internal.frontend_privacy_export_data(uuid)','d4de40977f9756e0befdd066e42b448a','d2788d0a0105a4454ed96bdd4f02a748',false,'','ss'),
      ('internal.staff_actor(text)','269f0871f156f57c029cedcab72f6c3f','269f0871f156f57c029cedcab72f6c3f',true,'','vv'),
      ('internal.append_only_guard()','dfac5657b00f4d86a399e04e44d2ea59','dfac5657b00f4d86a399e04e44d2ea59',false,'','vv'),
      ('internal.lock_verification_subject(uuid)','7b86872a4f8c8495ab393817fe360853','7b86872a4f8c8495ab393817fe360853',false,'','vv'),
      ('internal.current_verified_identity(uuid)','21ddcbe302db51a56431583aedae6957','21ddcbe302db51a56431583aedae6957',false,'','vv'),
      ('internal.posting_route_mode(text)','7f16f23615938c078778aa959ae84131','7f16f23615938c078778aa959ae84131',false,'','ss'),
      ('internal.posting_route_related(uuid,uuid)','d5cb811b5568d9abff6b0bad94e3ec43','d5cb811b5568d9abff6b0bad94e3ec43',false,'','ss'),
      ('internal.posting_permission_key(uuid,uuid)','e68443e62e1e9a76d40ab6b4a264c0a6','e68443e62e1e9a76d40ab6b4a264c0a6',false,'','vv'),
      ('internal.retention_reason(text)','e452f846d3d2bcff13706c6e315bb53b','e452f846d3d2bcff13706c6e315bb53b',false,'','vv'),
      ('internal.audit_reason(text)','3c0489dd22dd648ed557bcb0272294cb','3c0489dd22dd648ed557bcb0272294cb',false,'','ii'),
      ('internal.write_post_projection(uuid)','aea4b9d7f9b4aa62308d71f6061abdd4','aea4b9d7f9b4aa62308d71f6061abdd4',false,'','vv'),
      ('internal.identity_upload_assessment(uuid,text,text,text,timestamp with time zone)',null::text,'cf3e6d3420d7a21a076d1511b643436c',false,'','ss'),
      ('internal.posting_route_reason(text)',null::text,'1256fa235c06ba8a47fbe2a1979e3a60',false,'','vv'),
      ('internal.assert_posting_route_block_staff(uuid,uuid)',null::text,'8900d76dce99b3bdfd9119411fef530e',false,'','vv'),
      ('internal.lift_frontend_content_hold(uuid,uuid,text)',null::text,'2047c21613b05a62ba69cbe4d5cfad63',false,'','vv'),
      ('internal.posting_route_stop_guard()',null::text,'ece6e533c9a0af4fb1b5889be3b1844f',false,'','vv'),
      ('internal.stop_posting_route(uuid,text)',null::text,'bbbcff0a993f33b66b95ea95b5fd8809',false,'','vv'),
      ('internal.propose_posting_route_restore(uuid,text)',null::text,'d6812e7018cd7e75c3be3b7abb52ce0f',false,'','vv'),
      ('internal.review_posting_route_restore(uuid,timestamp with time zone,boolean)',null::text,'fb05723d3342f4a38ff85ae11d52d57d',false,'','vv'),
      ('internal.end_posting_route(uuid,text)',null::text,'ce6f228ce471c722e8c4eb5c9839dbc2',false,'','vv'),
      ('internal.posting_route_kept(uuid)',null::text,'2b545169498afd3a5a4c4dc4a10b4800',false,'','ss'),
      ('internal.posting_route_proposal_event_guard()',null::text,'758b566dba7c10044d01826f1e1cd63a',false,'','vv'),
      ('internal.posting_route_retention_step(text,uuid,uuid)',null::text,'5b87a84d7b23ea944388722e63e4d2cc',false,'','vv'),
      ('internal.retention_posting_routes(integer)',null::text,'608df4b35bc73ddafded910ddde68ea4',false,'','vv')
    ) v(signature,reviewed,applied,definer,member,volatility) loop
    select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p where p.oid=to_regprocedure(fn.signature);
    waiting:=waiting and body is not distinct from fn.reviewed;
    done:=done and body is not distinct from fn.applied;
    if body is distinct from fn.reviewed and body is distinct from fn.applied then
      raise exception 'posting route stops precondition: % is not the reviewed body (%)',fn.signature,coalesce(body,'missing') using errcode='55000';
    end if;
    -- "create or replace" and the grants below would put these back silently.
    if body is not null and (not exists(select 1 from pg_proc p where p.oid=to_regprocedure(fn.signature)
        and pg_get_userbyid(p.proowner)='postgres' and p.prosecdef=fn.definer and not p.proisstrict
        and p.provolatile=substr(fn.volatility,case when md5(replace(p.prosrc,E'\r\n',E'\n'))=fn.applied then 2 else 1 end,1)::"char"
        and p.proconfig=array['search_path=pg_catalog'])
      or exists(select 1 from (values('anon'),('authenticated'),('service_role')) r(role)
        where has_function_privilege(r.role,to_regprocedure(fn.signature),'execute') <> (fn.member=r.role)
          or has_function_privilege(r.role,to_regprocedure(fn.signature),'execute with grant option'))) then
      raise exception 'posting route stops precondition: the settings or grants of % were changed',fn.signature using errcode='55000';
    end if;
  end loop;
  tables:=(select md5(string_agg(x.line,E'\n' order by x.line collate "C")) from (
      select 'column '||c.relname||'.'||a.attname||' '||format_type(a.atttypid,a.atttypmod)||' '||a.attnotnull||' '||coalesce(pg_get_expr(d.adbin,d.adrelid),'') as line
        from pg_class c join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
          left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
        where c.relnamespace='private'::regnamespace and c.relname in ('posting_route_stops','posting_route_stop_holds','posting_route_proposal_events','posting_route_permissions','posting_route_id_holds','posting_route_settings') and c.relkind='r'
      union all select 'table '||c.relname||' '||c.relrowsecurity||' '||pg_get_userbyid(c.relowner)||' '||
          exists(select 1 from unnest(array['anon','authenticated','service_role']) r(role) where has_any_column_privilege(r.role,c.oid,'select,insert,update,references')
            or has_table_privilege(r.role,c.oid,'delete,truncate,trigger'))
        from pg_class c where c.relnamespace='private'::regnamespace and c.relname in ('posting_route_stops','posting_route_stop_holds','posting_route_proposal_events','posting_route_permissions','posting_route_id_holds','posting_route_settings','frontend_staff_nonpayment_audit_events') and c.relkind in ('r','v')
      union all select 'constraint '||k.conname||' '||k.convalidated||' '||pg_get_constraintdef(k.oid) from pg_constraint k
        where k.conrelid in (select c.oid from pg_class c where c.relnamespace='private'::regnamespace and c.relname in ('posting_route_stops','posting_route_stop_holds','posting_route_proposal_events','posting_route_permissions','posting_route_id_holds','posting_route_settings')) and k.contype<>'n'
      union all select 'index '||pg_get_indexdef(i.indexrelid)||' '||i.indisvalid from pg_index i
        where i.indrelid in (select c.oid from pg_class c where c.relnamespace='private'::regnamespace and c.relname in ('posting_route_stops','posting_route_stop_holds','posting_route_proposal_events','posting_route_permissions','posting_route_id_holds','posting_route_settings'))
      union all select 'trigger '||t.tgenabled::text||' '||pg_get_triggerdef(t.oid) from pg_trigger t join pg_class c on c.oid=t.tgrelid
        where not t.tgisinternal and c.relnamespace='private'::regnamespace and c.relname in ('posting_route_stops','posting_route_stop_holds','posting_route_proposal_events','posting_route_permissions','posting_route_id_holds','posting_route_settings')
      union all select 'view '||coalesce(array_to_string(c.reloptions,','),'')||' '||pg_get_viewdef(c.oid) from pg_class c
        where c.relnamespace='private'::regnamespace and c.relname='frontend_staff_nonpayment_audit_events') x);
  if waiting then
    if tables is distinct from '2926ae4bbc74f1c20465e28bdcf9485f' then
      raise exception 'posting route stops precondition: a table or the view is not as reviewed (%)',tables using errcode='55000'; end if;
    if exists(select 1 from private.posting_route_permissions) or exists(select 1 from private.posting_route_settings s where s.mode<>'off') then
      raise exception 'posting route stops precondition: an approval exists or a route is open' using errcode='55000'; end if;
  elsif not done or tables is distinct from '7572ebbe35abc96792048481e98da380' then
    raise exception 'posting route stops precondition: only part of this update is present, or it was changed (%)',coalesce(tables,'missing') using errcode='55000';
  end if;
end$$;

create table if not exists private.posting_route_stops (
  id uuid primary key default gen_random_uuid(),
  permission_id uuid not null references private.posting_route_permissions(id) on delete restrict,
  stopped_by uuid not null references auth.users(id) on delete restrict,
  stopped_at timestamptz not null,
  reason text not null constraint posting_route_stops_reason_check check (char_length(reason) between 5 and 500),
  restore_proposed_by uuid references auth.users(id) on delete restrict,
  restore_proposed_at timestamptz,
  restore_reason text constraint posting_route_stops_restore_reason_check check (char_length(restore_reason) between 5 and 500),
  restored_by uuid references auth.users(id) on delete restrict,
  restored_at timestamptz,
  constraint posting_route_stops_proposal_check check ((restore_proposed_at is null)=(restore_proposed_by is null)
    and (restore_proposed_at is null)=(restore_reason is null)),
  constraint posting_route_stops_restored_check check ((restored_at is null)=(restored_by is null)
    and (restored_at is null or (restore_proposed_by is not null and restored_by<>restore_proposed_by)))
);
create unique index if not exists posting_route_stops_open_idx on private.posting_route_stops(permission_id) where restored_at is null;
create index if not exists posting_route_stops_permission_idx on private.posting_route_stops(permission_id);
create index if not exists posting_route_stops_stopped_by_idx on private.posting_route_stops(stopped_by);
create index if not exists posting_route_stops_proposed_by_idx on private.posting_route_stops(restore_proposed_by) where restore_proposed_by is not null;
create index if not exists posting_route_stops_restored_by_idx on private.posting_route_stops(restored_by) where restored_by is not null;
comment on table private.posting_route_stops is 'Posting routes: each time staff stopped an approval, and the two staff members who restored it.';

create table if not exists private.posting_route_stop_holds (
  hold_id uuid primary key references private.frontend_content_holds(id) on delete cascade,
  stop_id uuid not null references private.posting_route_stops(id) on delete restrict
);
create index if not exists posting_route_stop_holds_stop_idx on private.posting_route_stop_holds(stop_id);
comment on table private.posting_route_stop_holds is 'Posting routes: the posts hidden by a stop. Such a hold is released only by restoring the stop.';

create table if not exists private.posting_route_proposal_events (
  id uuid primary key default gen_random_uuid(),
  kind text not null constraint posting_route_proposal_events_kind_check check (kind in ('restore','block_release')),
  target_id uuid not null,
  owner_id uuid references auth.users(id) on delete set null,
  event text not null constraint posting_route_proposal_events_event_check check (event in ('proposed','rejected')),
  actor_id uuid not null references auth.users(id) on delete restrict,
  reason text constraint posting_route_proposal_events_reason_check check (char_length(reason) between 5 and 500),
  created_at timestamptz not null,
  constraint posting_route_proposal_events_shape_check check ((event='proposed')=(reason is not null))
);
create index if not exists posting_route_proposal_events_owner_idx on private.posting_route_proposal_events(owner_id);
create index if not exists posting_route_proposal_events_actor_idx on private.posting_route_proposal_events(actor_id);
comment on table private.posting_route_proposal_events is 'Posting routes: append-only log of who asked to restore an approval or release a block, and who refused it.';

alter table private.posting_route_stops owner to postgres;
alter table private.posting_route_stops enable row level security;
revoke all on private.posting_route_stops from public, anon, authenticated, service_role;
alter table private.posting_route_stop_holds owner to postgres;
alter table private.posting_route_stop_holds enable row level security;
revoke all on private.posting_route_stop_holds from public, anon, authenticated, service_role;
alter table private.posting_route_proposal_events owner to postgres;
alter table private.posting_route_proposal_events enable row level security;
revoke all on private.posting_route_proposal_events from public, anon, authenticated, service_role;

alter table private.posting_route_permissions add column if not exists details_cleared_at timestamptz;
alter table private.posting_route_permissions alter column approved_name drop not null, alter column phone drop not null;
alter table private.posting_route_permissions drop constraint posting_route_permissions_details_check;
alter table private.posting_route_permissions add constraint posting_route_permissions_details_check check (
  case when details_cleared_at is not null then ended_at is not null and approved_name is null and phone is null
      and sign_in_email is null and address_text is null and registration_number is null
    else approved_name is not null and phone is not null and case route
      when 'shop_visit' then address_text is not null and registration_number is null and sign_in_email is null
      else registration_number is not null and sign_in_email is not null and address_text is null end end);
comment on column private.posting_route_permissions.details_cleared_at is 'When the checked details were deleted, 12 months after the approval ended.';
alter table private.posting_route_id_holds drop constraint posting_route_id_holds_source_check;
alter table private.posting_route_id_holds add constraint posting_route_id_holds_source_check check (source in ('refused','returned','upload'));
comment on table private.posting_route_id_holds is 'Posting routes: an ID check that was refused or returned, or an ID refused at its upload, until staff clear it. Without its reason.';

CREATE OR REPLACE FUNCTION internal.identity_upload_assessment(p_owner uuid, p_fingerprint text, p_document_sha256 text, p_selfie_sha256 text, p_now timestamptz)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
declare risk integer:=0; blocked boolean; route_clash boolean;
begin
  if p_owner is null or p_fingerprint !~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'
    or p_document_sha256 !~ '^[a-f0-9]{64}$' or p_selfie_sha256 !~ '^[a-f0-9]{64}$' then raise exception 'bounded processing receipt required' using errcode='22023'; end if;
  route_clash:=internal.posting_route_identity_clash(p_owner,p_fingerprint) is not null;
  blocked:=route_clash or exists(select 1 from private.banned_identities b where b.identity_hmac=p_fingerprint and b.retain_until>p_now)
    or exists(select 1 from private.accepted_identity_facts f where f.owner_id<>p_owner and f.identity_hmac=p_fingerprint and f.revoked_at is null);
  if route_clash or exists(select 1 from private.accepted_identity_facts f where f.owner_id<>p_owner and f.identity_hmac=p_fingerprint and f.revoked_at is null)
    or exists(select 1 from private.evidence_artifacts a where a.owner_id<>p_owner and a.content_sha256 in(p_document_sha256,p_selfie_sha256) and a.state in('clean','uploaded')) then risk:=75; end if;
  if (select count(*) from private.verification_identity_submissions s where s.owner_id=p_owner and s.created_at>p_now-interval '24 hours')>=3 then risk:=greatest(risk,80); end if;
  return jsonb_build_object('blocked',blocked,'risk_score',risk);
end;
$function$;
alter function internal.identity_upload_assessment(uuid,text,text,text,timestamp with time zone) owner to postgres;
revoke all on function internal.identity_upload_assessment(uuid,text,text,text,timestamp with time zone) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.posting_route_reason(p_reason text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare note text:=internal.retention_reason(btrim(p_reason));
begin
  -- The text rule of the posting route tables.
  if note ~ '^[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]|[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]$|[\u0001-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u2028-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\U000E0000-\U000E0FFF]' then
    raise exception 'remove hidden formatting characters' using errcode='22023'; end if;
  if char_length(note) not between 5 and 500 then
    raise exception 'a reason of 5 to 500 characters required' using errcode='22023'; end if;
  return note;
end;
$function$;
alter function internal.posting_route_reason(text) owner to postgres;
revoke all on function internal.posting_route_reason(text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.assert_posting_route_block_staff(p_staff uuid, p_block uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare b private.posting_route_blocks;
begin
  select x.* into strict b from private.posting_route_blocks x where x.id=p_block;
  perform internal.assert_posting_route_staff(p_staff,b.owner_id,'account:restore');
  -- Never a detail of the staff member, now or before: what links an erased
  -- account to its details goes earlier than the block.
  if ((b.kind='identity' and (exists(select 1 from private.accepted_identity_facts f where f.owner_id=p_staff and f.identity_hmac=b.value)
        or exists(select 1 from private.posting_route_identities i where i.owner_id=p_staff and i.identity_hmac=b.value and i.corrected_at is null)))
      or (b.kind='phone' and exists(select 1 from private.verification_phone_proofs p where p.owner_id=p_staff and p.phone=b.value)
        or exists(select 1 from private.posting_route_permissions r where r.owner_id=p_staff and r.phone=b.value))) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
end;
$function$;
alter function internal.assert_posting_route_block_staff(uuid,uuid) owner to postgres;
revoke all on function internal.assert_posting_route_block_staff(uuid,uuid) from public, anon, authenticated, service_role;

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
        and internal.posting_permission_key(subject,target) is not null and exists(select 1 from private.frontend_restorable_posts x where x.id=target) then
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

CREATE OR REPLACE FUNCTION internal.posting_route_stop_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if tg_op='DELETE' then
    if current_setting('vm.retention',true)='on' then return old; end if;
    raise exception 'a stop is kept' using errcode='23514'; end if;
  -- Only its restoring is recorded, once.
  if old.restored_at is not null or (to_jsonb(new)-array['restore_proposed_by','restore_proposed_at','restore_reason','restored_by','restored_at'])
      is distinct from (to_jsonb(old)-array['restore_proposed_by','restore_proposed_at','restore_reason','restored_by','restored_at'])
    or (new.restored_at is not null and (new.restore_proposed_by,new.restore_proposed_at,new.restore_reason)
      is distinct from (old.restore_proposed_by,old.restore_proposed_at,old.restore_reason)) then
    raise exception 'a stop is not changed' using errcode='23514'; end if;
  return new;
end;
$function$;
alter function internal.posting_route_stop_guard() owner to postgres;
revoke all on function internal.posting_route_stop_guard() from public, anon, authenticated, service_role;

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
revoke all on function internal.stop_posting_route(uuid,text) from public, anon, authenticated, service_role;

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
revoke all on function internal.propose_posting_route_restore(uuid,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.review_posting_route_restore(p_stop uuid, p_proposed_at timestamptz, p_approve boolean)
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
revoke all on function internal.review_posting_route_restore(uuid,timestamp with time zone,boolean) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.end_posting_route(p_owner uuid, p_reason text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare ended uuid;
begin
  -- The system ends an open approval; the caller holds the account's lock.
  update private.posting_route_permissions r set ended_at=greatest(clock_timestamp(),r.granted_at),end_reason=p_reason
    where r.owner_id=p_owner and r.ended_at is null returning r.id into ended;
  if ended is null then return false; end if;
  insert into private.posting_route_permission_events(permission_id,event,reason) values(ended,'ended',p_reason);
  return true;
end;
$function$;
alter function internal.end_posting_route(uuid,text) owner to postgres;
revoke all on function internal.end_posting_route(uuid,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.posting_route_kept(p_owner uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  -- Nothing of an account is deleted under a legal hold, a fraud hold or an
  -- open report.
  select exists(select 1 from private.legal_holds h where h.subject_id=p_owner and h.released_at is null)
    or exists(select 1 from private.evidence_cases c join private.evidence_fraud_holds f on f.case_id=c.id
      where c.subject_id=p_owner and f.closed_at is null)
    or exists(select 1 from private.reports r where r.status='open' and p_owner in(r.subject_account_id,r.duplicate_owner_b))
    or exists(select 1 from private.reports r join private.posts p on p.id=r.post_id where r.status='open' and p.owner_id=p_owner);
$function$;
alter function internal.posting_route_kept(uuid) owner to postgres;
revoke all on function internal.posting_route_kept(uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.posting_route_proposal_event_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if tg_op='DELETE' then
    if current_setting('vm.retention',true)='on' then return old; end if;
  -- Only the removal of the account itself clears who it was about.
  elsif tg_op='UPDATE' and old.owner_id is not null and new.owner_id is null
    and (to_jsonb(new)-'owner_id')=(to_jsonb(old)-'owner_id')
    and not exists(select 1 from auth.users u where u.id=old.owner_id) then return new; end if;
  raise exception '% is append-only',tg_table_name using errcode='23514';
end;
$function$;
alter function internal.posting_route_proposal_event_guard() owner to postgres;
revoke all on function internal.posting_route_proposal_event_guard() from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.posting_route_retention_step(p_step text, p_owner uuid, p_id uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare done integer:=0; n integer;
begin
  -- One account's part of internal.retention_posting_routes, under its lock:
  -- whatever is true now decides, not what the list said.
  if p_step<>'ran_out' and p_owner is not null then
    -- A report being sent in right now holds these rows: that account waits.
    perform 1 from auth.users u where u.id=p_owner for update nowait;
    perform 1 from private.posts p where p.owner_id=p_owner order by p.id for update nowait;
    if internal.posting_route_kept(p_owner) then return 0; end if;
  end if;
  if p_step='ran_out' then
    if exists(select 1 from private.posting_route_permissions r where r.id=p_id and r.ended_at is null and r.expires_at<=statement_timestamp())
      and internal.end_posting_route(p_owner,'The approval ran out.') then done:=1; end if;
  elsif p_step='details' then
    update private.posting_route_permissions set approved_name=null,phone=null,sign_in_email=null,address_text=null,registration_number=null,
      details_cleared_at=clock_timestamp() where id=p_id and details_cleared_at is null;
    get diagnostics done=row_count;
    delete from private.posting_route_identities i where i.permission_id=p_id;
  elsif p_step='history' then
    if exists(select 1 from private.posting_route_stops s join private.posting_route_stop_holds x on x.stop_id=s.id
        join private.frontend_content_holds h on h.id=x.hold_id where s.permission_id=p_id and h.released_at is null) then return 0; end if;
    delete from private.posting_route_stop_holds x using private.posting_route_stops s where s.id=x.stop_id and s.permission_id=p_id;
    delete from private.posting_route_proposal_events e using private.posting_route_stops s
      where e.kind='restore' and e.target_id=s.id and s.permission_id=p_id;
    delete from private.posting_route_stops s where s.permission_id=p_id;
    delete from private.posting_route_permission_events e where e.permission_id=p_id;
    delete from private.posting_route_permissions r where r.id=p_id;
    get diagnostics done=row_count;
  elsif p_step='checks' then
    if exists(select 1 from private.posting_route_permissions r where r.owner_id=p_owner) then return 0; end if;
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

CREATE OR REPLACE FUNCTION internal.retention_posting_routes(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare v record; due jsonb:='[]'::jsonb; n integer; failed integer:=0;
  waited text:=current_setting('lock_timeout'); counts jsonb:='{"ran_out":0,"details":0,"history":0,"checks":0,"blocks":0,"proposals":0}'::jsonb;
begin
  -- ran_out: an approval whose time is over has ended. details: 12 months after
  -- the end, the confirmed person and the checked details. history: 5 years
  -- after the end, who did what and when, never while a post is still hidden
  -- by its stop. checks: refused ID checks and staff answers, after 12 months
  -- and as long as an approval of the account is on record. blocks: at their
  -- own end, as ID bans. proposals: 5 years, to release a block. In any order,
  -- so what fails every time never keeps the rest from its turn.
  perform pg_catalog.set_config('lock_timeout','500ms',true);
  begin
    select coalesce(jsonb_agg(to_jsonb(x)),'[]'::jsonb) into due from (
    (select 'ran_out' as step,r.owner_id,r.id from private.posting_route_permissions r
      where r.ended_at is null and r.expires_at<=statement_timestamp() order by random() limit p_limit)
    union all (select 'details',r.owner_id,r.id from private.posting_route_permissions r
      where r.ended_at<=statement_timestamp()-interval '12 months' and r.details_cleared_at is null
        and not internal.posting_route_kept(r.owner_id) order by random() limit p_limit)
    union all (select 'history',r.owner_id,r.id from private.posting_route_permissions r
      where r.ended_at<=statement_timestamp()-interval '5 years' and r.details_cleared_at is not null
        and not internal.posting_route_kept(r.owner_id)
        and not exists(select 1 from private.posting_route_stops s join private.posting_route_stop_holds x on x.stop_id=s.id
          join private.frontend_content_holds h on h.id=x.hold_id where s.permission_id=r.id and h.released_at is null)
      order by random() limit p_limit)
    union all (select 'checks',c.owner_id,null from (
        select h.owner_id,h.held_at as at from private.posting_route_id_holds h where h.held_at<=statement_timestamp()-interval '12 months'
        union all select a.owner_id,a.answered_at from private.posting_route_staff_answers a where a.answered_at<=statement_timestamp()-interval '12 months') c
      where not exists(select 1 from private.posting_route_permissions r where r.owner_id=c.owner_id) and not internal.posting_route_kept(c.owner_id)
      group by c.owner_id order by random() limit p_limit)
    union all (select 'blocks',b.owner_id,null from private.posting_route_blocks b
      where b.owner_id is not null and b.retain_until<=statement_timestamp() and not internal.posting_route_kept(b.owner_id)
      group by b.owner_id order by random() limit p_limit)
    union all (select 'blocks',null,b.id from private.posting_route_blocks b
      where b.owner_id is null and b.retain_until<=statement_timestamp() order by random() limit p_limit)
    union all (select 'proposals',e.owner_id,null from private.posting_route_proposal_events e
      where e.kind='block_release' and e.owner_id is not null and e.created_at<=statement_timestamp()-interval '5 years' and not internal.posting_route_kept(e.owner_id)
      group by e.owner_id order by random() limit p_limit)
    union all (select 'proposals',null,e.id from private.posting_route_proposal_events e
      where e.kind='block_release' and e.owner_id is null and e.created_at<=statement_timestamp()-interval '5 years' order by random() limit p_limit)
    ) x;
  exception when others then
    -- The rest of the clean-up never waits for, or fails with, this part.
    failed:=1; raise warning 'posting route clean-up not read: %',sqlstate;
  end;
  -- A row in use is left for the next run, without waiting for it.
  perform pg_catalog.set_config('lock_timeout','5ms',true);
  for v in select x.step,x.owner_id,x.id from jsonb_to_recordset(due) x(step text,owner_id uuid,id uuid)
  loop
    if v.owner_id is not null and not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(v.owner_id::text,2408)) then continue; end if;
    -- Each on its own: a failure is counted and tried again at the next run.
    begin
      n:=internal.posting_route_retention_step(v.step,v.owner_id,v.id);
      counts:=jsonb_set(counts,array[v.step],to_jsonb((counts->>v.step)::integer+n));
    exception when lock_not_available then null; -- in use: at the next run
    when others then
      failed:=failed+1;
      raise warning 'posting route clean-up % failed: %',v.step,sqlstate;
    end;
  end loop;
  perform pg_catalog.set_config('lock_timeout',waited,true);
  return counts||jsonb_build_object('failed',failed);
end;
$function$;
alter function internal.retention_posting_routes(integer) owner to postgres;
revoke all on function internal.retention_posting_routes(integer) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.posting_route_permission_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
-- address_key is generated after this trigger.
declare life constant text[]:=array['expires_at','paused_at','pause_reason','stopped_at','stop_reason','ended_at','end_reason','address_key'];
  details constant text[]:=array['approved_name','phone','sign_in_email','address_text','address_key','registration_number','details_cleared_at'];
begin
  if tg_op='UPDATE' then
    -- The clean-up removes the details of an approval that ended long ago and
    -- nothing else; a check of the table makes sure that they all go.
    if old.details_cleared_at is null and new.details_cleared_at is not null and old.ended_at is not null
      and current_setting('vm.retention',true)='on' and (to_jsonb(new)-details)=(to_jsonb(old)-details) then return new; end if;
    -- Only a pause, a stop, the end or an earlier expiry may be recorded. Any
    -- other change, and a longer term, is a new approval.
    if (to_jsonb(new)-life) is distinct from (to_jsonb(old)-life) or new.expires_at>old.expires_at then
      raise exception 'an approval is not changed' using errcode='23514'; end if;
    if old.ended_at is not null and (to_jsonb(new)-'address_key'::text) is distinct from (to_jsonb(old)-'address_key'::text) then
      raise exception 'an ended approval stays ended' using errcode='23514'; end if;
    -- Only two staff members undo a stop (internal.review_posting_route_restore).
    if old.stopped_at is not null and (new.stopped_at,new.stop_reason) is distinct from (old.stopped_at,old.stop_reason)
      and not (new.stopped_at is null and new.stop_reason is null and exists(select 1 from private.posting_route_stops s
        where s.permission_id=new.id and s.stopped_at=old.stopped_at and s.restored_at is not null)) then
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
  for v in select r.phone as value from private.posting_route_permissions r where r.owner_id=new.account_id and r.phone is not null
      union select h.phone from private.verification_phone_proofs h where h.owner_id=new.account_id order by 1 loop
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone-release:'||v.value,2702));
  end loop;
  -- Only what was checked for an approval of the banned account, and phone
  -- numbers it proved by code. A number another person proves now stays free.
  -- The address and the email domain are flags for staff and block nobody.
  for v in
    select 'identity' as kind,i.identity_hmac as value from private.posting_route_identities i where i.owner_id=new.account_id and i.corrected_at is null
    union select 'phone',p.phone from (
        select r.phone from private.posting_route_permissions r where r.owner_id=new.account_id and r.phone is not null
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

CREATE OR REPLACE FUNCTION internal.assert_posting_route_staff(p_staff uuid, p_owner uuid, p_capability text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  -- Staff act on a posting route only with a current role, a current accepted ID
  -- review of their own, their answer that they are independent of the account,
  -- and nothing that links them to it. Single-administrator mode changes none
  -- of this. One neutral refusal. Without an account (it was erased) only the
  -- role and the ID review are asked.
  if p_staff is null
    or not exists(select 1 from private.staff_roles s join private.staff_capabilities c on c.role=s.role and c.capability=p_capability
      where s.user_id=p_staff and s.revoked_at is null)
    or internal.current_verified_identity(p_staff) is null
    or (p_owner is not null and (internal.posting_route_related(p_staff,p_owner)
    or not coalesce((select a.independent from private.posting_route_staff_answers a
      where a.staff_id=p_staff and a.owner_id=p_owner order by a.answered_at desc,a.id desc limit 1),false))) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  if p_owner is null then return; end if;
  perform internal.assert_staff_not_referrer(p_staff,p_owner);
  if exists(select 1 from private.account_acquisitions a join private.partners p on p.id=a.partner_id
      where a.account_id=p_owner and internal.posting_route_related(p.account_id,p_staff)) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
end;
$function$;
alter function internal.assert_posting_route_staff(uuid,uuid,text) owner to postgres;
revoke all on function internal.assert_posting_route_staff(uuid,uuid,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.propose_posting_route_block_release(p_block uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('account:restore'); note text; subject uuid; b private.posting_route_blocks; now_at timestamptz;
begin
  note:=internal.posting_route_reason(p_reason);
  -- The account first, as the lifting of a ban does.
  select x.owner_id into subject from private.posting_route_blocks x where x.id=p_block;
  if subject is not null then perform internal.lock_evidence_subject(subject); end if;
  select x.* into b from private.posting_route_blocks x where x.id=p_block for update;
  actor:=internal.staff_actor('account:restore'); now_at:=clock_timestamp();
  if b.id is null or b.kind in ('address','email_domain') or b.lifted_at is not null or b.released_at is not null or b.retain_until<=now_at then
    raise exception 'block unavailable' using errcode='PT409',detail='posting_route_block_changed'; end if;
  perform internal.assert_posting_route_block_staff(actor,b.id);
  -- A wrongly confirmed person: end that approval first.
  if b.kind='identity' and exists(select 1 from private.posting_route_identities i join private.posting_route_permissions r on r.id=i.permission_id
      where i.owner_id=b.owner_id and i.identity_hmac=b.value and r.ended_at is null) then
    raise exception 'end the approval first' using errcode='PT409',detail='posting_route_block_changed'; end if;
  if b.release_proposed_at>now_at-interval '7 days' then
    raise exception 'a release is already waiting' using errcode='PT409',detail='posting_route_block_changed'; end if;
  update private.posting_route_blocks set release_proposed_by=actor,release_proposed_at=now_at,release_reason=note where id=b.id;
  insert into private.posting_route_proposal_events(kind,target_id,owner_id,event,actor_id,reason,created_at) values('block_release',b.id,b.owner_id,'proposed',actor,note,now_at);
  return jsonb_build_object('block_id',b.id,'status','proposed','proposed_at',now_at);
end;
$function$;
alter function internal.propose_posting_route_block_release(uuid,text) owner to postgres;
revoke all on function internal.propose_posting_route_block_release(uuid,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.review_posting_route_block_release(p_block uuid, p_proposed_at timestamp with time zone, p_approve boolean)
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
  perform internal.assert_posting_route_block_staff(actor,b.id);
  if not p_approve then
    update private.posting_route_blocks set release_proposed_by=null,release_proposed_at=null,release_reason=null where id=b.id;
    insert into private.posting_route_proposal_events(kind,target_id,owner_id,event,actor_id,created_at) values('block_release',b.id,b.owner_id,'rejected',actor,now_at);
    return jsonb_build_object('block_id',b.id,'status','rejected');
  end if;
  -- Two different people, and the first one may still do this.
  if b.release_proposed_by is null or internal.posting_route_related(actor,b.release_proposed_by) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  perform internal.assert_posting_route_block_staff(b.release_proposed_by,b.id);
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
  -- In turn with what is being decided about the account.
  perform internal.lock_evidence_subject(p_owner);
  actor:=internal.staff_actor('posting_route:review');
  insert into private.posting_route_staff_answers(staff_id,owner_id,independent) values(actor,p_owner,p_independent);
  return jsonb_build_object('owner_id',p_owner,'independent',p_independent);
end;
$function$;
alter function internal.record_posting_route_staff_answer(uuid,boolean) owner to postgres;
revoke all on function internal.record_posting_route_staff_answer(uuid,boolean) from public, anon, authenticated, service_role;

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
  -- Nor may a detail it frees be their own.
  for v in select b.id from private.posting_route_blocks b where b.restriction_id=x.id and b.kind in('identity','phone') order by b.id loop
    perform internal.assert_posting_route_block_staff(x.lifted_by,v.id);
  end loop;
end;
$function$;
alter function internal.finish_posting_route_lift(uuid) owner to postgres;
revoke all on function internal.finish_posting_route_lift(uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.assess_identity_upload(p_owner uuid, p_fingerprint text, p_document_sha256 text, p_selfie_sha256 text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare result jsonb:=internal.identity_upload_assessment(p_owner,p_fingerprint,p_document_sha256,p_selfie_sha256,clock_timestamp());
begin
  -- An ID refused here leaves no record, so it is noted for the posting routes,
  -- without its reason, until staff clear it. Only for an account with an open
  -- approval or while a route is open; nothing is noted for anyone else.
  if (result->>'blocked')::boolean and (exists(select 1 from private.posting_route_permissions r where r.owner_id=p_owner and r.ended_at is null)
      or internal.posting_route_mode('shop_visit')<>'off' or internal.posting_route_mode('company')<>'off') then
    perform internal.lock_evidence_subject(p_owner);
    -- One open note per account, as old as its last refusal; none once an ID
    -- was accepted or the approval ended while this waited.
    if not exists(select 1 from private.accepted_identity_facts f where f.owner_id=p_owner and f.revoked_at is null)
      and (exists(select 1 from private.posting_route_permissions r where r.owner_id=p_owner and r.ended_at is null)
        or internal.posting_route_mode('shop_visit')<>'off' or internal.posting_route_mode('company')<>'off') then
      update private.posting_route_id_holds h set held_at=clock_timestamp() where h.owner_id=p_owner and h.source='upload' and h.cleared_at is null;
      if not found then
        insert into private.posting_route_id_holds(owner_id,source,source_id) values(p_owner,'upload',gen_random_uuid()); end if;
    end if;
  end if;
  return result;
end;
$function$;
alter function internal.assess_identity_upload(uuid,text,text,text) owner to postgres;
revoke all on function internal.assess_identity_upload(uuid,text,text,text) from public, anon, authenticated, service_role;
grant execute on function internal.assess_identity_upload(uuid,text,text,text) to service_role;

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
revoke all on function internal.release_frontend_content_hold(uuid,integer,text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.close_account_evidence(p_user_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare closure private.account_closures; scheduled integer; trial_fingerprints integer;
begin
  perform internal.lock_evidence_subject(p_user_id);
  -- 20261126001811: never an account with an active staff role (the same
  -- check as internal.order_account_erasure), under the per-person lock an
  -- admin invitation claim also takes.
  if exists (select 1 from private.staff_roles s where s.user_id = p_user_id and s.revoked_at is null) then
    raise exception 'end the staff roles of this account first' using errcode = 'PT409', detail = 'staff_account';
  end if;
  perform e.id from private.evidence_cases e where e.subject_id=p_user_id order by e.id for update;
  insert into private.account_closures (user_id, closed_at, evidence_delete_after)
  values (p_user_id, statement_timestamp(), statement_timestamp() + interval '90 days')
  on conflict (user_id) do nothing;
  select * into closure from private.account_closures x where x.user_id = p_user_id;
  -- 20270102090000: an open posting route approval ends; its records then
  -- follow their own periods (internal.retention_posting_routes).
  perform internal.end_posting_route(p_user_id, 'The account was closed.');
  update private.evidence_artifacts a
    set retain_until = least(coalesce(a.retain_until,'infinity'::timestamptz), closure.evidence_delete_after)
  where a.owner_id = p_user_id and a.state in ('uploaded', 'clean', 'rejected')
    and a.retain_until is distinct from least(coalesce(a.retain_until,'infinity'::timestamptz), closure.evidence_delete_after);
  get diagnostics scheduled = row_count;
  -- DEC-27: detach the trial fingerprint and keep it 3 years after closure.
  update private.trial_identities set owner_id = null, entitlement_id = null,
    detached_at = closure.closed_at, retain_until = closure.closed_at + interval '3 years'
  where owner_id = p_user_id;
  get diagnostics trial_fingerprints = row_count;
  -- 20261119025106: an open package invoice request is withdrawn, so it leaves
  -- the staff queue and no invoice is issued to a closed account.
  update private.package_invoice_requests set status = 'withdrawn', closed_at = statement_timestamp()
    where account_id = p_user_id and status in ('requested', 'awaiting_approval');
  update private.evidence_cases set status = 'closed', claimed_by = null, claim_expires_at = null,claim_nonce=null,
    version=least(version::bigint+1,2147483647)::integer
  where subject_id = p_user_id and status = 'open' and kind in('kyc','business');
  return jsonb_build_object('closed_at', closure.closed_at,
    'evidence_delete_after', closure.evidence_delete_after, 'scheduled', scheduled,
    'trial_fingerprints_detached', trial_fingerprints);
end$function$;
alter function internal.close_account_evidence(uuid) owner to postgres;
revoke all on function internal.close_account_evidence(uuid) from public, anon, authenticated, service_role;
grant execute on function internal.close_account_evidence(uuid) to service_role;

CREATE OR REPLACE FUNCTION internal.retention_staff_records(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare access_log integer; decisions integer; moderation integer; queue_events integer; reports integer;
  restriction_cases integer:=0; fraud_holds integer; roles integer; holds integer; candidate record; due uuid[];
  appeals integer; content_holds integer; role_changes integer; claim_events integer; slot_limits integer; lookups integer;
begin
  delete from private.evidence_access_log where id in(select l.id from private.evidence_access_log l
    where l.accessed_at<statement_timestamp()-interval '2 years' order by l.accessed_at limit p_limit);
  get diagnostics access_log=row_count;

  select coalesce(array_agg(x.id),'{}') into due from (select d.id from private.decisions d
    where d.status<>'proposed' and coalesce(d.approved_at,d.withdrawn_at)<statement_timestamp()-interval '2 years'
      and not (d.status='approved' and d.action='restrict_account')
      and not exists(select 1 from private.accepted_identity_facts f where f.decision_id=d.id)
      and not exists(select 1 from private.identity_ban_bindings b where b.decision_id=d.id)
      and not exists(select 1 from private.banned_identities b where b.decision_id=d.id)
    order by coalesce(d.approved_at,d.withdrawn_at) limit p_limit for update skip locked) x;
  delete from private.identity_review_proposals where decision_id=any(due);
  delete from private.identity_ban_proposal_requests where decision_id=any(due);
  delete from private.decisions where id=any(due);
  get diagnostics decisions=row_count;

  delete from private.moderation_log where id in(select m.id from private.moderation_log m
    where m.decided_at<statement_timestamp()-interval '2 years' order by m.decided_at limit p_limit);
  get diagnostics moderation=row_count;
  delete from private.queue_claim_events where id in(select e.id from private.queue_claim_events e
    where e.created_at<statement_timestamp()-interval '2 years' order by e.created_at limit p_limit);
  get diagnostics queue_events=row_count;
  delete from private.reports where id in(select r.id from private.reports r
    where r.status<>'open' and r.resolved_at<statement_timestamp()-interval '2 years'
      -- Never while an appeal against a warning it gave still waits.
      and not exists(select 1 from private.frontend_report_action_receipts c join private.frontend_appeals a on a.action_id=c.id
        where c.report_id=r.id and a.status='submitted')
    order by r.resolved_at limit p_limit for update skip locked);
  get diagnostics reports=row_count;

  -- Restriction cases opened only to browse identity history, never decided.
  for candidate in
    select c.id,c.subject_id from private.evidence_cases c
    where c.kind='restriction' and c.created_at<statement_timestamp()-interval '2 years'
      and (c.claim_expires_at is null or c.claim_expires_at<=clock_timestamp())
      and not exists(select 1 from private.decisions d where d.case_id=c.id)
      and not exists(select 1 from private.evidence_access_log l where l.case_id=c.id)
      and not exists(select 1 from private.evidence_artifacts a where a.case_id=c.id)
      and not exists(select 1 from private.evidence_fraud_holds h where h.case_id=c.id)
    order by c.created_at limit p_limit
  loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(candidate.subject_id::text,2408)) then continue; end if;
    delete from private.evidence_cases c where c.id=candidate.id
      and not exists(select 1 from private.decisions d where d.case_id=c.id)
      and not exists(select 1 from private.evidence_access_log l where l.case_id=c.id);
    restriction_cases:=restriction_cases+1;
  end loop;

  delete from private.evidence_fraud_holds where id in(select h.id from private.evidence_fraud_holds h
    where h.closed_at<statement_timestamp()-interval '2 years' order by h.closed_at limit p_limit for update skip locked);
  get diagnostics fraud_holds=row_count;
  delete from private.staff_roles where id in(select r.id from private.staff_roles r
    where r.revoked_at<statement_timestamp()-interval '5 years' order by r.revoked_at limit p_limit for update skip locked);
  get diagnostics roles=row_count;
  delete from private.legal_holds where id in(select h.id from private.legal_holds h
    where h.released_at<statement_timestamp()-interval '5 years' order by h.released_at limit p_limit for update skip locked);
  get diagnostics holds=row_count;
  -- Decided appeals: 2 years, like reports, once the decision appealed is
  -- gone (while it stands, its appeal stops a second one). Released content
  -- holds: 2 years, never while an appeal against them waits.
  delete from private.frontend_appeals where id in(select a.id from private.frontend_appeals a
    where a.resolved_at<statement_timestamp()-interval '2 years'
      and not exists(select 1 from private.frontend_appealable_actions x where x.id=a.action_id)
    order by a.resolved_at limit p_limit for update skip locked);
  get diagnostics appeals=row_count;
  delete from private.frontend_content_holds where id in(select h.id from private.frontend_content_holds h
    where h.released_at<statement_timestamp()-interval '2 years'
      and not exists(select 1 from private.frontend_appeals a where a.action_id=h.id and a.status='submitted')
      -- Of a posting route stop: kept with it (internal.retention_posting_routes).
      and not exists(select 1 from private.posting_route_stop_holds x where x.hold_id=h.id)
    order by h.released_at limit p_limit for update skip locked);
  get diagnostics content_holds=row_count;
  -- Staff role change proposals: 5 years after they were decided or
  -- expired, like staff roles.
  delete from private.frontend_staff_role_changes where id in(select c.id from private.frontend_staff_role_changes c
    where coalesce(c.decided_at,c.expires_at)<statement_timestamp()-interval '5 years'
    order by c.created_at limit p_limit for update skip locked);
  get diagnostics role_changes=row_count;
  -- Evidence case claims: 2 years, like queue claims.
  delete from private.frontend_evidence_claim_events where id in(select e.id from private.frontend_evidence_claim_events e
    where e.created_at<statement_timestamp()-interval '2 years' order by e.created_at limit p_limit);
  get diagnostics claim_events=row_count;
  -- Raised slot limits: 2 years after they ended or were ended early.
  delete from private.individual_slot_limits where id in(select l.id from private.individual_slot_limits l
    where coalesce(l.revoked_at,l.ends_at)<statement_timestamp()-interval '2 years'
    order by l.ends_at limit p_limit for update skip locked);
  get diagnostics slot_limits=row_count;
  -- Staff account searches: 2 years, like the other staff access logs.
  delete from private.staff_account_lookups where id in(select l.id from private.staff_account_lookups l
    where l.looked_up_at<statement_timestamp()-interval '2 years' order by l.looked_up_at,l.id limit p_limit);
  get diagnostics lookups=row_count;
  return jsonb_build_object('evidence_access_log',access_log,'decisions',decisions,'moderation_log',moderation,
    'queue_claim_events',queue_events,'reports',reports,'restriction_cases',restriction_cases,
    'fraud_holds',fraud_holds,'staff_roles',roles,'legal_holds',holds,'appeals',appeals,
    'content_holds',content_holds,'staff_role_changes',role_changes,'evidence_claim_events',claim_events,
    'slot_limits',slot_limits,'account_lookups',lookups);
end;
$function$;
alter function internal.retention_staff_records(integer) owner to postgres;
revoke all on function internal.retention_staff_records(integer) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.run_retention(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare result jsonb;
begin
  if p_limit is null or p_limit not between 1 and 5000 then
    raise exception 'limit 1 to 5000' using errcode='22023'; end if;
  perform pg_catalog.set_config('vm.retention','on',true);
  perform internal.purge_frontend_post_commands(p_limit);perform internal.purge_frontend_post_actions(p_limit); result:=jsonb_build_object(
    'accounts',internal.run_account_erasures(least(p_limit,20)),
    'privacy_requests',internal.retention_privacy_requests(p_limit),
    'inbox',internal.purge_expired_inbox(p_limit),
    'identity_bans',internal.purge_expired_identity_bans(p_limit),
    'trial_identities',internal.purge_expired_trial_identities(p_limit),
    'verification',internal.retention_verification(p_limit),
    'staff_records',internal.retention_staff_records(p_limit),
    'commerce',internal.retention_commerce(p_limit),
    'operations',internal.retention_operations(p_limit),
    'member_invitations',internal.purge_member_invitations(p_limit),
    'capture_handoffs',internal.purge_capture_handoffs(p_limit),
    'copy_drafts',internal.purge_copy_drafts(p_limit),
    'social_share',internal.retention_social_share(p_limit),
    'posting_routes',internal.retention_posting_routes(p_limit));
  perform pg_catalog.set_config('vm.retention','off',true);
  return result;
end;
$function$;
alter function internal.run_retention(integer) owner to postgres;
revoke all on function internal.run_retention(integer) from public, anon, authenticated, service_role;
grant execute on function internal.run_retention(integer) to service_role;

CREATE OR REPLACE FUNCTION internal.frontend_privacy_export_data(p_subject uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
declare entry record;items jsonb;row_count integer;result jsonb:='{}';size_so_far bigint:=0;
begin
  for entry in select * from (values
    ('profile',$q$select account_id,display_name,bio,legal_first_name,legal_last_name,legal_name_locked_at,created_at,updated_at from private.profiles where account_id=$1$q$),
    ('account',$q$select id,email,email_confirmed_at,phone,phone_confirmed_at,created_at,last_sign_in_at from auth.users where id=$1 and deleted_at is null$q$),
    ('listing_drafts',$q$select category_key,price_mode,price_cents,price_negotiable,revision,expires_at from private.listing_price_drafts where owner_id=$1$q$),
    ('post_templates',$q$select id,kind,name,data,created_at,updated_at from private.post_templates where owner_id=$1 order by created_at,id$q$),
    ('posts',$q$select p.id,p.kind,p.area,p.category_key,p.activity_key,p.title,p.description,p.province_id,p.city_id,p.locality_label,
      p.status,p.status_reason,p.created_at,p.submitted_at,p.published_at,p.visible_until,p.edit_of,
      l.price_mode,l.price_cents,l.price_negotiable,l.attributes,b.business_type,e.starts_at,e.ends_at,e.timezone,
      s.slug,d.data presentation,d.contacts contact_details,c.channels,cp.source_post_id copied_from
      from private.posts p left join private.listing_details l on l.post_id=p.id left join private.business_details b on b.post_id=p.id
      left join private.event_details e on e.post_id=p.id left join private.post_slugs s on s.post_id=p.id
      left join private.post_presentations d on d.post_id=p.id left join private.post_contacts c on c.post_id=p.id
      left join private.post_copies cp on cp.post_id=p.id
      where p.owner_id=$1 order by p.created_at,p.id$q$),
    ('post_reviews',$q$select m.post_id,m.edit_id,m.decision,m.reason,m.decided_at,m.price_only
      from private.moderation_log m join private.posts p on p.id=m.post_id where p.owner_id=$1 order by m.decided_at,m.id$q$),
    ('media_metadata',$q$select id,kind,size_bytes,mime,width,height,state,created_at,deleted_at from private.media_objects where owner_id=$1 order by created_at,id$q$),
    ('payments',$q$select p.id,p.product_kind,p.target_post_id,p.amount_cents,p.currency,p.status,p.fulfillment_status,p.merchant_reference,
      p.provider,p.created_at,p.completed_at,coalesce((p.snapshot->>'renewal')::boolean,false) renewal,
      p.snapshot->'cooling_off_consent' cooling_off_consent,p.snapshot->'renewal_starts' renewal_starts,
      (select jsonb_agg(jsonb_build_object('line_number',l.line_number,'amount_cents',l.amount_cents,'status',l.status,
          'renews_entitlement_id',l.renews_entitlement_id,'slot_count',l.slot_count,'reversal_kind',l.reversal_kind,
          'reversed_at',l.reversed_at)
        order by l.line_number) from private.payment_lines l where l.payment_id=p.id) lines
      from private.payments p where p.owner_id=$1 order by p.created_at,p.id$q$),
    ('invoices',$q$select i.id,i.payment_id,i.invoice_number,i.amount_ex_vat_cents,i.vat_cents,i.total_cents,i.description,i.issued_at
      from private.invoices i join private.payments p on p.id=i.payment_id where p.owner_id=$1 order by i.issued_at,i.id$q$),
    ('customer_invoices',$q$select i.invoice_number,i.status,i.description,i.slots,i.unit_price_cents,i.total_cents,i.issued_at,i.due_on,
      i.buyer_name,i.buyer_address,i.buyer_registration_number,i.buyer_saved_at,i.cooling_off_consent_at,i.cooling_off_consent_version,
      i.payment_id,i.paid_at,i.voided_at,(select array_agg(l.payment_id order by l.attempt) from private.customer_invoice_payments l
        where l.invoice_id=i.id) payment_attempts
      from private.customer_invoices i where i.account_id=$1 order by i.issued_at,i.id$q$),
    ('bank_transfers',$q$select t.id,t.payment_id,v.duration_days term_days,t.slots,t.amount_received_cents,t.bank_reference,t.cleared_on,
      t.cooling_off_waiver_confirmed,t.status,t.recorded_at,t.confirmed_at,t.declined_at,t.expired_at
      from private.invoice_transfers t join private.plan_versions v on v.id=t.plan_version_id where t.account_id=$1 order by t.recorded_at,t.id$q$),
    ('entitlements',$q$select id,source,area,slot_capacity,activations_per_period,activation_period_days,max_photos,max_videos,starts_at,ends_at,status,revoked_reason,
      renews_entitlement_id,slot_id,package_id
      from private.entitlements where owner_id=$1 order by created_at,id$q$),
    ('house_slot_events',$q$select h.entitlement_id,h.action,h.ends_at,h.recorded_at from private.house_slot_events h
      join private.entitlements e on e.id=h.entitlement_id where e.owner_id=$1 order by h.recorded_at,h.id$q$),
    ('lost_day_additions',$q$select r.entitlement_id,r.days,r.starts_before,r.starts_after,r.ends_before,r.ends_after,r.reason,r.created_at
      from private.lost_day_additions r join private.entitlements e on e.id=r.entitlement_id where e.owner_id=$1 order by r.created_at,r.id$q$),
    ('slot_packages',$q$select id,term_days,slot_count,created_at from private.slot_packages where owner_id=$1
      order by created_at,id$q$),
    ('package_invoice_requests',$q$select r.id,r.term_days,r.slots,r.unit_price_cents,r.total_cents,r.requested_at,r.consent_at,
      r.consent_version,r.status,r.closed_at,(select i.invoice_number from private.customer_invoices i where i.id=r.invoice_id) invoice_number,
      r.kind,r.package_id,r.days_left,r.invoiced_days
      from private.package_invoice_requests r where r.account_id=$1 order by r.requested_at,r.id$q$),
    ('post_activations',$q$select post_id,entitlement_id,activated_at,released_at,release_reason,continued
      from private.post_activations where owner_id=$1 order by activated_at,id$q$),
    ('event_submissions',$q$select post_id,submitted_at,released_at,release_reason
      from private.event_submissions where owner_id=$1 order by submitted_at,id$q$),
    ('introductory_trials',$q$select post_id,trial_entitlement_id,claimed_at,converted_at
      from private.post_trial_claims where owner_id=$1 order by claimed_at,post_id$q$),
    ('intro_trial_requests',$q$select post_id,requested_at from private.intro_trial_requests where owner_id=$1
      order by requested_at,post_id$q$),
    ('posting_terms',$q$select version,document_hash,accepted_at from private.posting_terms_acceptances where owner_id=$1 order by accepted_at,version$q$),
    ('signup_terms',$q$select version,document_hash,method,accepted_at from private.signup_terms_acceptances where account_id=$1$q$),
    ('communication_choices',$q$select purpose,granted,wording_version,recorded_at from private.communication_choice_events
      where account_id=$1 order by recorded_at,id$q$),
    ('social_share_choices',$q$select c.post_id,c.granted,c.wording_version,c.terms_version,c.source,c.recorded_at
      from (select l.* from (select distinct on (post_id) post_id,granted,wording_version,terms_version,source,recorded_at,id
        from private.post_social_share_events where account_id=$1 order by post_id,recorded_at desc,id desc) l
        order by l.recorded_at desc,l.id limit 2000) c$q$),
    ('social_share_history',$q$select h.post_id,h.granted,h.wording_version,h.terms_version,h.source,h.recorded_at
      from (select post_id,granted,wording_version,terms_version,source,recorded_at,id from private.post_social_share_events
        where account_id=$1 order by recorded_at desc,id limit 2000) h$q$),
    ('social_share_history_summary',$q$select count(*) total,min(recorded_at) first_at,max(recorded_at) last_at
      from private.post_social_share_events where account_id=$1$q$),
    ('verification_cases',$q$select id,kind,status,created_at from private.evidence_cases where subject_id=$1 order by created_at,id$q$),
    ('verification_reviews',$q$select r.case_id,r.reason,r.decision,r.created_at from private.verification_return_requests r join private.evidence_cases c on c.id=r.case_id
      where c.subject_id=$1 order by r.created_at,r.id$q$),
    ('evidence_metadata',$q$select id,case_id,purpose,state,size_bytes,created_at,retain_until,deleted_at
      from private.evidence_artifacts where owner_id=$1 order by created_at,id$q$),
    ('identity_checks',$q$select id,case_id,status,start_first_name,start_last_name,consent_version,consented_at,
      created_at,finished_at,asked_at,ask_reason
      from private.identity_checks where owner_id=$1 order by created_at,id$q$),
    ('identity_submissions',$q$select s.id,s.case_id,n.legal_first_name,n.legal_last_name,s.consent_version,s.consented_at,
      s.created_at,s.number_ciphertext is not null id_number_kept,s.number_erased_at id_number_erased_at,
      f.reviewed_at accepted_at,f.revoked_at acceptance_ended_at
      from private.verification_identity_submissions s
      left join private.identity_submission_names n on n.submission_id=s.id and n.owner_id=s.owner_id
      left join private.accepted_identity_facts f on f.submission_id=s.id and f.owner_id=s.owner_id
      where s.owner_id=$1 order by s.created_at,s.id$q$),
    ('business_checks',$q$select b.id,b.business_id,b.kind,b.status,b.seen_method,b.visit_address,b.available_slots,
      b.screenshots_consent_at,b.scheduled_for,b.proposed_for,b.public_city,b.reason_code,b.review_note,
      b.created_at,b.decided_at,b.expires_at,b.revoked_at,c.registration_number,c.route,c.submitted_at,
      c.registered_name,c.accepted_role,c.position_title,c.registered_office,c.representative_email,
      c.representative_position,c.representative_verified_at
      from private.frontend_business_checks b left join private.frontend_cipc_reviews c on c.check_id=b.id
      where b.owner_id=$1 order by b.created_at,b.id$q$),
    ('business_check_messages',$q$select m.id,m.check_id,m.author_role,m.body,m.created_at
      from private.frontend_business_check_messages m join private.frontend_business_checks b on b.id=m.check_id
      where b.owner_id=$1 order by m.created_at,m.id$q$),
    ('verified_companies',$q$select registration_number,registered_name,accepted_role,position_title,business_id,decided_at,expires_at
      from private.account_companies where owner_id=$1 order by decided_at,registration_number$q$),
    ('posting_route_approvals',$q$select r.route,r.approved_name,r.phone,r.sign_in_email,r.city_id,r.address_text,r.registration_number,
      i.confirmed_name,i.recorded_at person_confirmed_at,r.granted_at,r.expires_at,r.paused_at,r.stopped_at,r.ended_at,r.details_cleared_at
      from private.posting_route_permissions r left join private.posting_route_identities i on i.permission_id=r.id and i.corrected_at is null
      where r.owner_id=$1 order by r.granted_at,r.id$q$),
    ('phone_verification',$q$select phone,verified_at,contact_changed_at,revoked_at from private.verification_phone_proofs where owner_id=$1 order by verified_at,id$q$),
    ('locality_verification',$q$select province_id,city_id,assurance,confirmed_at from private.verification_localities where owner_id=$1$q$),
    ('locality_changes',$q$select from_province_id,from_city_id,to_province_id,to_city_id,changed_at
      from private.verification_locality_changes where owner_id=$1 order by changed_at,id$q$),
    ('enquiries_sent',$q$select id,post_id,message,created_at from private.enquiries where sender_account_id=$1 order by created_at,id$q$),
    ('enquiries_received',$q$select id,post_id,message,status,created_at from private.enquiries where owner_id=$1 order by created_at,id$q$),
    ('post_likes',$q$select l.post_id,l.created_at from (select post_id,created_at,id from private.post_likes
      where account_id=$1 order by created_at desc,id limit 2000) l$q$),
    ('post_likes_summary',$q$select count(*) total,min(created_at) first_at,max(created_at) last_at
      from private.post_likes where account_id=$1$q$),
    ('notifications',$q$select id,kind,post_id,created_at,read_at from private.notifications where account_id=$1 order by created_at,id$q$),
    ('reports_submitted',$q$select id,post_id,coalesce(frontend_reason,category) category,description,status,created_at,resolved_at
      from private.reports where reporter_id=$1 order by created_at,id$q$),
    ('moderation_decisions',$q$select id,kind,reason,starts_at,ends_at,active from private.frontend_appealable_actions
      where account_id=$1 order by starts_at,id$q$),
    ('appeals',$q$select id,action_id,kind,reason,status,reviewer_rationale,created_at,resolved_at from private.frontend_appeals
      where appellant_id=$1 order by created_at,id$q$),
    ('organisation_applications',$q$select id,organisation_id,programme_id,post_id,reason,member_reference,share_representative_name,consented_at,
      status,info_request,info_response,decision_at,decision_note,created_at from private.organisation_applications where applicant_id=$1 order by created_at,id$q$),
    ('organisation_affiliations',$q$select a.id,a.organisation_id,a.programme_id,a.post_id,a.affiliation_type,a.status,a.confirmed_at,a.revoked_at,a.revoke_reason
      from private.organisation_affiliations a where a.account_id=$1 order by a.created_at,a.id$q$),
    ('organisation_roles',$q$select organisation_id,role,created_at from private.organisation_admins where account_id=$1 order by created_at,organisation_id$q$),
    ('institution_registrations',$q$select id,name,organisation_type,website,official_email,status,created_at,decided_at,decision_reason,organisation_id
      from private.organisation_registrations where applicant_id=$1 order by created_at,id$q$),
    ('sponsorships',$q$select id,organisation_id,post_id,sponsor_type,status,starts_at,ends_at,ended_at,end_reason
      from private.organisation_sponsorships where owner_id=$1 order by created_at,id$q$),
    ('partner_account',$q$select id,code,status,commission_bps,created_at,updated_at,agreement_version,agreement_accepted_at,
      agreement_signed_name from private.partners where account_id=$1 order by created_at,id$q$),
    ('partner_commissions',$q$select c.id,c.base_cents,c.rate_bps,c.amount_cents,c.status,c.eligible_at,c.approved_at,c.paid_at,c.reversed_at
      from private.partner_commissions c join private.partners p on p.id=c.partner_id where p.account_id=$1 order by c.created_at,c.id$q$),
    ('partner_payouts',$q$select y.id,y.amount_cents,y.commission_cents,y.clawback_cents,y.reference,y.created_at
      from private.partner_payouts y join private.partners p on p.id=y.partner_id where p.account_id=$1 order by y.created_at,y.id$q$),
    ('acquisition',$q$select source,campaign,landing_path,referrer_host,first_touch_at,recorded_at from private.account_acquisitions where account_id=$1$q$),
    ('account_closure',$q$select closed_at,evidence_delete_after from private.account_closures where user_id=$1$q$),
    ('data_requests',$q$select id,type,description,status,received_at,due_by,extended_due_at,extension_reason,response_summary,completed_at
      from private.privacy_requests where subject_user_id=$1 order by received_at,id$q$)
  ) as registry(dataset,statement) loop
    execute 'select coalesce(jsonb_agg(to_jsonb(x)),''[]''::jsonb),count(*) from ('||entry.statement||' limit 2501)x'
      into items,row_count using p_subject;
    size_so_far:=size_so_far+octet_length(items::text);
    if row_count>2500 or size_so_far>4194304 then raise exception 'privacy export exceeds the direct delivery limit' using errcode='PT413';end if;
    result:=result||jsonb_build_object(entry.dataset,items);
  end loop;
  return result;
end$function$;
alter function internal.frontend_privacy_export_data(uuid) owner to postgres;
revoke all on function internal.frontend_privacy_export_data(uuid) from public, anon, authenticated, service_role;

create or replace view private.frontend_staff_nonpayment_audit_events with (security_invoker=true) as
 SELECT 'moderation:'::text || m.id::text AS id,
    m.decided_at AS occurred_at,
    m.staff_id AS actor_id,
    m.post_id AS target_id,
    'post'::text AS target_type,
        CASE
            WHEN m.self_approved THEN 'post:self_approved'::text
            ELSE 'post:'::text || m.decision
        END AS action,
    m.reason
   FROM private.moderation_log m
UNION ALL
 SELECT 'evidence_access:'::text || e.id::text AS id,
    e.accessed_at AS occurred_at,
    e.staff_id AS actor_id,
    e.case_id AS target_id,
    'case'::text AS target_type,
    'evidence:read'::text AS action,
    e.purpose AS reason
   FROM private.evidence_access_log e
UNION ALL
 SELECT 'decision_proposed:'::text || d.id::text AS id,
    d.proposed_at AS occurred_at,
    d.proposed_by AS actor_id,
    d.case_id AS target_id,
    'case'::text AS target_type,
    'decision:proposed'::text AS action,
    NULL::text AS reason
   FROM private.decisions d
UNION ALL
 SELECT 'decision_approved:'::text || d.id::text AS id,
    d.approved_at AS occurred_at,
    d.approved_by AS actor_id,
    d.case_id AS target_id,
    'case'::text AS target_type,
    'decision:approved'::text AS action,
    NULL::text AS reason
   FROM private.decisions d
  WHERE d.approved_at IS NOT NULL
UNION ALL
 SELECT 'decision_withdrawn:'::text || d.id::text AS id,
    d.withdrawn_at AS occurred_at,
    d.withdrawn_by AS actor_id,
    d.case_id AS target_id,
    'case'::text AS target_type,
    'decision:withdrawn'::text AS action,
    d.withdrawal_reason AS reason
   FROM private.decisions d
  WHERE d.withdrawn_at IS NOT NULL
UNION ALL
 SELECT 'organisation:'::text || o.id::text AS id,
    o.created_at AS occurred_at,
    o.actor_id,
    o.organisation_id AS target_id,
    'organisation'::text AS target_type,
    'organisation:'::text || o.action AS action,
    o.reason
   FROM private.organisation_events o
UNION ALL
 SELECT 'partner:'::text || p.id::text AS id,
    p.created_at AS occurred_at,
    p.actor_id,
    p.partner_id AS target_id,
    'partner'::text AS target_type,
    'partner:'::text || p.action AS action,
    p.reason
   FROM private.partner_events p
UNION ALL
 SELECT 'queue:'::text || q.id::text AS id,
    q.created_at AS occurred_at,
    q.actor_id,
    COALESCE(q.post_id, q.report_id) AS target_id,
        CASE
            WHEN q.post_id IS NULL THEN 'report'::text
            ELSE 'post'::text
        END AS target_type,
    'queue:'::text || q.event AS action,
    q.reason
   FROM private.queue_claim_events q
UNION ALL
 SELECT 'staff_granted:'::text || r.id::text AS id,
    r.granted_at AS occurred_at,
    r.granted_by AS actor_id,
    r.user_id AS target_id,
    'account'::text AS target_type,
    'staff:granted'::text AS action,
    NULL::text AS reason
   FROM private.staff_roles r
UNION ALL
 SELECT 'staff_revoked:'::text || r.id::text AS id,
    r.revoked_at AS occurred_at,
    r.revoked_by AS actor_id,
    r.user_id AS target_id,
    'account'::text AS target_type,
    'staff:revoked'::text AS action,
    NULL::text AS reason
   FROM private.staff_roles r
  WHERE r.revoked_at IS NOT NULL
UNION ALL
 SELECT 'governance_note:'::text || g.id::text AS id,
    g.created_at AS occurred_at,
    g.actor_id,
    d.case_id AS target_id,
    'case'::text AS target_type,
    'governance:'::text || g.action AS action,
    g.reason
   FROM private.frontend_governance_events g
     JOIN private.decisions d ON d.id = g.decision_id
UNION ALL
 SELECT 'feature_flag:'::text || f.id::text AS id,
    f.created_at AS occurred_at,
    f.actor_id,
    f.flag_id AS target_id,
    'feature_flag'::text AS target_type,
    'feature_flag:updated'::text AS action,
    f.reason
   FROM private.frontend_feature_flag_events f
UNION ALL
 SELECT 'evidence_claim:'::text || h.id::text AS id,
    h.created_at AS occurred_at,
    h.actor_id,
    h.case_id AS target_id,
    'case'::text AS target_type,
    'queue:'::text || h.event AS action,
    h.reason
   FROM private.frontend_evidence_claim_events h
UNION ALL
 SELECT 'report_action:'::text || r.id::text AS id,
    r.created_at AS occurred_at,
    r.actor_id,
    r.report_id AS target_id,
    'report'::text AS target_type,
    ('report:'::text || r.action) ||
        CASE r.status
            WHEN 'proposed'::text THEN '_proposed'::text
            WHEN 'emergency_applied'::text THEN '_emergency'::text
            ELSE ''::text
        END AS action,
    r.reason
   FROM private.frontend_report_action_receipts r
UNION ALL
 SELECT 'appeal_submit:'::text || a.id AS id,
    a.created_at AS occurred_at,
    a.appellant_id AS actor_id,
    a.appellant_id AS target_id,
    'account'::text AS target_type,
    'appeal:submitted'::text AS action,
    NULL::text AS reason
   FROM private.frontend_appeals a
UNION ALL
 SELECT 'appeal_review:'::text || a.id AS id,
    a.resolved_at AS occurred_at,
    a.reviewer_id AS actor_id,
    a.appellant_id AS target_id,
    'account'::text AS target_type,
    'appeal:'::text || a.status AS action,
    a.reviewer_rationale AS reason
   FROM private.frontend_appeals a
  WHERE a.resolved_at IS NOT NULL
UNION ALL
 SELECT 'restriction_lift:'::text || x.id AS id,
    x.lifted_at AS occurred_at,
    x.lifted_by AS actor_id,
    x.account_id AS target_id,
    'account'::text AS target_type,
    'restriction:lifted'::text AS action,
    x.lift_reason AS reason
   FROM private.frontend_account_restrictions x
  WHERE x.lifted_at IS NOT NULL
UNION ALL
 SELECT 'privacy_request:'::text || e.id AS id,
    e.occurred_at,
    e.actor_id,
    e.request_id AS target_id,
    'case'::text AS target_type,
    'privacy:'::text || e.action AS action,
    NULL::text AS reason
   FROM private.privacy_request_events e
UNION ALL
 SELECT 'staff_role_proposal:'::text || x.id AS id,
    x.created_at AS occurred_at,
    x.proposer_id AS actor_id,
    x.target_id,
    'account'::text AS target_type,
    'staff_role:proposed'::text AS action,
    x.reason
   FROM private.frontend_staff_role_changes x
  WHERE NOT x.direct_removal
UNION ALL
 SELECT 'staff_role_outcome:'::text || x.id AS id,
    x.decided_at AS occurred_at,
    x.reviewer_id AS actor_id,
    x.target_id,
    'account'::text AS target_type,
    'staff_role:'::text || x.status AS action,
    COALESCE(x.note, x.reason) AS reason
   FROM private.frontend_staff_role_changes x
  WHERE x.status <> 'proposed'::text
UNION ALL
 SELECT 'account_lookup:'::text || l.id::text AS id,
    l.looked_up_at AS occurred_at,
    l.staff_id AS actor_id,
    l.account_id AS target_id,
    'account'::text AS target_type,
    'account:looked_up'::text AS action,
        CASE
            WHEN l.account_id IS NULL THEN 'No account found'::text
            ELSE NULL::text
        END AS reason
   FROM private.staff_account_lookups l
UNION ALL
 SELECT 'post_take_down:'::text || h.id::text AS id,
    h.applied_at AS occurred_at,
    h.actor_id,
    h.post_id AS target_id,
    'post'::text AS target_type,
    'post:taken_down'::text AS action,
    h.reason
   FROM private.frontend_content_holds h
  WHERE NOT (EXISTS ( SELECT 1
           FROM private.frontend_report_action_receipts r
          WHERE r.id = h.id))
UNION ALL
 SELECT 'member_invitation:'::text || i.id::text AS id,
    i.created_at AS occurred_at,
    i.actor_id,
    NULL::uuid AS target_id,
    'member_invitation'::text AS target_type,
    'member_invitation:'::text ||
        CASE i.action
            WHEN 'invite'::text THEN 'sent'::text
            WHEN 'renew'::text THEN 'renewed'::text
            ELSE 'withdrawn'::text
        END AS action,
    NULL::text AS reason
   FROM private.member_invitation_events i
UNION ALL
 SELECT 'identity_check_mode:'::text || m.id::text AS id,
    m.changed_at AS occurred_at,
    m.changed_by AS actor_id,
    NULL::uuid AS target_id,
    'setting'::text AS target_type,
    'identity_check:mode_changed'::text AS action,
    (((replace(m.from_mode, '_'::text, ' '::text) || ' to '::text) || replace(m.to_mode, '_'::text, ' '::text)) || ': '::text) || internal.audit_reason(m.reason) AS reason
   FROM private.identity_check_mode_events m
UNION ALL
 SELECT 'signup_mode:'::text || m.id::text AS id,
    m.changed_at AS occurred_at,
    m.changed_by AS actor_id,
    NULL::uuid AS target_id,
    'setting'::text AS target_type,
    'signup:mode_changed'::text AS action,
    (((replace(m.from_mode, '_'::text, ' '::text) || ' to '::text) || replace(m.to_mode, '_'::text, ' '::text)) || ': '::text) || internal.audit_reason(m.reason) AS reason
   FROM private.signup_mode_events m
UNION ALL
 SELECT 'support_ticket:'::text || md5((t.ticket_id::text || ':'::text) || t.revision::text) AS id,
    t.created_at AS occurred_at,
    t.actor_id,
    t.ticket_id AS target_id,
    'support_ticket'::text AS target_type,
    'support_ticket:status_changed'::text AS action,
    'Status: '::text || replace(t.status, '_'::text, ' '::text) AS reason
   FROM private.support_ticket_events t
UNION ALL
 SELECT 'social_share:'::text || s.id::text AS id,
    s.recorded_at AS occurred_at,
    s.staff_id AS actor_id,
    s.post_id AS target_id,
    'post'::text AS target_type,
    'social_share:'::text || s.action AS action,
        CASE s.platform
            WHEN 'facebook'::text THEN 'Facebook'::text
            WHEN 'instagram'::text THEN 'Instagram'::text
            WHEN 'tiktok'::text THEN 'TikTok'::text
            WHEN 'youtube'::text THEN 'YouTube'::text
            ELSE s.platform
        END AS reason
   FROM private.social_share_posting_events s
UNION ALL
 SELECT (('phone_release_'::text || v.step) || ':'::text) || n.release_key AS id,
        CASE v.step
            WHEN 'proposed'::text THEN n.release_proposed_at
            ELSE n.released_at
        END AS occurred_at,
        CASE v.step
            WHEN 'proposed'::text THEN n.release_proposed_by
            ELSE n.released_by
        END AS actor_id,
    NULL::uuid AS target_id,
    'phone_number'::text AS target_type,
    'phone_release:'::text || v.step AS action,
    NULL::text AS reason
   FROM ( SELECT md5(EXTRACT(epoch FROM b.release_proposed_at)::text ||
                CASE
                    WHEN (EXISTS ( SELECT 1
                       FROM private.banned_phone_numbers o
                      WHERE o.release_proposed_at = b.release_proposed_at AND o.phone <> b.phone)) THEN ((':'::text || min(b.identity_hmac)) || ':'::text) || b.phone
                    ELSE ''::text
                END) AS release_key,
            b.release_proposed_at,
            min(b.release_proposed_by::text)::uuid AS release_proposed_by,
            min(b.released_at) AS released_at,
            min(b.released_by::text)::uuid AS released_by
           FROM private.banned_phone_numbers b
          WHERE b.released_at IS NOT NULL
          GROUP BY b.phone, b.release_proposed_at) n
     CROSS JOIN ( VALUES ('proposed'::text), ('approved'::text)) v(step)
UNION ALL
 SELECT 'identity_accepted:'::text || f.id::text AS id,
    f.reviewed_at AS occurred_at,
    f.reviewed_by AS actor_id,
    s.case_id AS target_id,
    'case'::text AS target_type,
    'verification:identity_accepted'::text AS action,
    NULL::text AS reason
   FROM private.accepted_identity_facts f
     JOIN private.verification_identity_submissions s ON s.id = f.submission_id
  WHERE f.reviewed_by IS NOT NULL AND f.decision_id IS NULL
UNION ALL
 SELECT 'verification_return:'::text || r.id::text AS id,
    r.created_at AS occurred_at,
    r.reviewer_id AS actor_id,
    r.case_id AS target_id,
    'case'::text AS target_type,
    'verification:'::text ||
        CASE r.decision
            WHEN 'rejected'::text THEN 'rejected'::text
            ELSE 'returned'::text
        END AS action,
    NULL::text AS reason
   FROM private.verification_return_requests r
UNION ALL
 SELECT 'business_check:'::text || c.id::text AS id,
    c.decided_at AS occurred_at,
    c.reviewed_by AS actor_id,
    c.id AS target_id,
    'case'::text AS target_type,
    'business_check:'::text ||
        CASE
            WHEN c.status = 'rejected'::text THEN 'rejected'::text
            ELSE 'approved'::text
        END AS action,
        CASE c.kind
            WHEN 'seen'::text THEN 'Business viewing'::text
            ELSE 'Company registration'::text
        END AS reason
   FROM private.frontend_business_checks c
  WHERE c.reviewed_by IS NOT NULL AND c.decided_at IS NOT NULL AND (c.status = 'approved'::text OR c.revoked_at IS NOT NULL OR c.status = 'rejected'::text AND c.reason_code IS DISTINCT FROM 'documents_expired'::text)
UNION ALL
 SELECT 'business_check_ended:'::text || c.id::text AS id,
    c.revoked_at AS occurred_at,
    m.author_id AS actor_id,
    c.id AS target_id,
    'case'::text AS target_type,
    'business_check:ended'::text AS action,
        CASE c.kind
            WHEN 'seen'::text THEN 'Business viewing'::text
            ELSE 'Company registration'::text
        END ||
        CASE
            WHEN m.author_id IS NULL THEN '. The staff member is no longer on record'::text
            ELSE ''::text
        END AS reason
   FROM private.frontend_business_checks c
     LEFT JOIN LATERAL ( SELECT x.author_id
           FROM private.frontend_business_check_messages x
          WHERE x.check_id = c.id AND x.author_role = 'staff'::text AND x.created_at >= c.revoked_at
          ORDER BY x.created_at, x.id
         LIMIT 1) m ON true
  WHERE c.revoked_at IS NOT NULL
UNION ALL
 SELECT 'content_hold_release:'::text || h.id::text AS id,
    h.released_at AS occurred_at,
    h.released_by AS actor_id,
    h.post_id AS target_id,
    'post'::text AS target_type,
    'post:hold_released'::text AS action,
    internal.audit_reason(h.release_reason) AS reason
   FROM private.frontend_content_holds h
  WHERE h.released_by IS NOT NULL
UNION ALL
 SELECT 'legal_hold_placed:'::text || h.id::text AS id,
    h.placed_at AS occurred_at,
    h.placed_by AS actor_id,
    h.subject_id AS target_id,
    'account'::text AS target_type,
    'legal_hold:placed'::text AS action,
    internal.audit_reason(h.reason) AS reason
   FROM private.legal_holds h
UNION ALL
 SELECT 'legal_hold_released:'::text || h.id::text AS id,
    h.released_at AS occurred_at,
    h.released_by AS actor_id,
    h.subject_id AS target_id,
    'account'::text AS target_type,
    'legal_hold:released'::text AS action,
    NULL::text AS reason
   FROM private.legal_holds h
  WHERE h.released_by IS NOT NULL
UNION ALL
 SELECT 'fraud_hold_placed:'::text || h.id::text AS id,
    h.placed_at AS occurred_at,
    h.placed_by AS actor_id,
    h.case_id AS target_id,
    'case'::text AS target_type,
    'fraud_hold:placed'::text AS action,
    internal.audit_reason(h.reason) AS reason
   FROM private.evidence_fraud_holds h
UNION ALL
 SELECT 'fraud_hold_closed:'::text || h.id::text AS id,
    h.closed_at AS occurred_at,
    h.closed_by AS actor_id,
    h.case_id AS target_id,
    'case'::text AS target_type,
    'fraud_hold:closed'::text AS action,
    internal.audit_reason(h.close_reason) AS reason
   FROM private.evidence_fraud_holds h
  WHERE h.closed_by IS NOT NULL
UNION ALL
 SELECT 'cost_alarm:'::text || a.id::text AS id,
    a.acknowledged_at AS occurred_at,
    a.acknowledged_by AS actor_id,
    a.id AS target_id,
    'cost_alarm'::text AS target_type,
    'cost_alarm:acknowledged'::text AS action,
    (((replace(a.metric, '_'::text, ' '::text) || ', '::text) || a.level) || ', '::text) || a.period AS reason
   FROM private.cost_alarms a
  WHERE a.acknowledged_by IS NOT NULL
UNION ALL
 SELECT 'organisation_registration:'::text || r.id::text AS id,
    r.decided_at AS occurred_at,
    r.decided_by AS actor_id,
    r.id AS target_id,
    'organisation_registration'::text AS target_type,
    'organisation_registration:refused'::text AS action,
    internal.audit_reason(r.decision_reason) AS reason
   FROM private.organisation_registrations r
  WHERE r.status = 'refused'::text AND r.decided_by IS NOT NULL
UNION ALL
 SELECT 'organisation_note:'::text || n.id::text AS id,
    n.created_at AS occurred_at,
    n.author_id AS actor_id,
    n.organisation_id AS target_id,
    'organisation'::text AS target_type,
    'organisation:note_added'::text AS action,
    NULL::text AS reason
   FROM private.organisation_notes n
UNION ALL
 SELECT 'duplicate_flag:'::text || r.id::text AS id,
    r.created_at AS occurred_at,
    r.duplicate_created_by AS actor_id,
    r.id AS target_id,
    'report'::text AS target_type,
    'report:duplicate_flagged'::text AS action,
    internal.audit_reason(r.description) AS reason
   FROM private.reports r
  WHERE r.report_origin = 'staff'::text AND r.duplicate_created_by IS NOT NULL
UNION ALL
 SELECT 'duplicate_flag_outcome:'::text || r.id::text AS id,
    r.resolved_at AS occurred_at,
    r.resolved_by AS actor_id,
    r.id AS target_id,
    'report'::text AS target_type,
    'report:'::text || r.status AS action,
    internal.audit_reason(r.resolution_note) AS reason
   FROM private.reports r
  WHERE r.report_origin = 'staff'::text AND r.resolved_by IS NOT NULL AND NOT (EXISTS ( SELECT 1
           FROM private.frontend_report_action_receipts x
          WHERE x.report_id = r.id))
UNION ALL
 SELECT 'posting_route_event:'::text || e.id::text AS id,
    e.created_at AS occurred_at,
    e.actor_id AS actor_id,
    r.owner_id AS target_id,
    'account'::text AS target_type,
    'posting_route:'::text || e.event AS action,
    internal.audit_reason(e.reason) AS reason
   FROM private.posting_route_permission_events e
     JOIN private.posting_route_permissions r ON r.id = e.permission_id
  WHERE e.actor_id IS NOT NULL
UNION ALL
 SELECT 'posting_route_proposal:'::text || e.id::text AS id,
    e.created_at AS occurred_at,
    e.actor_id AS actor_id,
    e.owner_id AS target_id,
    'account'::text AS target_type,
    ((('posting_route:'::text || e.kind) || '_'::text) || e.event) AS action,
    internal.audit_reason(e.reason) AS reason
   FROM private.posting_route_proposal_events e
UNION ALL
 SELECT 'posting_route_check:'::text || h.id::text AS id,
    h.cleared_at AS occurred_at,
    h.cleared_by AS actor_id,
    h.owner_id AS target_id,
    'account'::text AS target_type,
    'posting_route:check_cleared'::text AS action,
    internal.audit_reason(h.clear_reason) AS reason
   FROM private.posting_route_id_holds h
  WHERE h.cleared_at IS NOT NULL
UNION ALL
 SELECT 'posting_route_answer:'::text || a.id::text AS id,
    a.answered_at AS occurred_at,
    a.staff_id AS actor_id,
    a.owner_id AS target_id,
    'account'::text AS target_type,
    CASE
            WHEN a.independent THEN 'posting_route:independent'::text
            ELSE 'posting_route:not_independent'::text
        END AS action,
    NULL::text AS reason
   FROM private.posting_route_staff_answers a
UNION ALL
 SELECT 'route_block_release:'::text || b.id::text AS id,
    b.released_at AS occurred_at,
    b.released_by AS actor_id,
    b.owner_id AS target_id,
    'account'::text AS target_type,
    'posting_route:block_released'::text AS action,
    internal.audit_reason(b.release_reason) AS reason
   FROM private.posting_route_blocks b
  WHERE b.released_at IS NOT NULL;
alter view private.frontend_staff_nonpayment_audit_events owner to postgres;
revoke all on private.frontend_staff_nonpayment_audit_events from public, anon, authenticated, service_role;

create or replace trigger posting_route_stop_guard before update or delete on private.posting_route_stops
  for each row execute function internal.posting_route_stop_guard();
create or replace trigger posting_route_stops_no_truncate before truncate on private.posting_route_stops
  for each statement execute function internal.append_only_guard();
create or replace trigger posting_route_proposal_events_append_only before update or delete on private.posting_route_proposal_events
  for each row execute function internal.posting_route_proposal_event_guard();
create or replace trigger posting_route_proposal_events_no_truncate before truncate on private.posting_route_proposal_events
  for each statement execute function internal.append_only_guard();

commit;
