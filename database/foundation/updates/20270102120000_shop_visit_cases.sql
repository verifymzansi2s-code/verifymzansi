-- Shop visits, records and safety rules (2 January 2027). Both routes stay off and
-- no other setting can be stored; no command creates a visit yet, so nothing
-- changes for any member or staff member.
--
-- Seven new private tables, closed to every API role: private.posting_route_cases
-- and its people, codes, typed entries (fingerprints only), photos, calls and
-- history. A visit is an evidence case of its own kind, posting_route, and its
-- photos have their own purpose, route_visit_photo.
-- 3 new internal functions without any grant, and 3 triggers:
-- 1. internal.end_posting_route_case: the one way a visit ends.
-- 2. internal.clear_posting_route_case: removes what was noted on an ended visit.
-- 3. internal.posting_route_artifact_guard: a visit photo belongs to a visit, and
--    a visit takes no other file.
-- Thirteen replaced bodies; no argument, result field of the website or grant changes:
-- 4. internal.claim_evidence_case, internal.propose_decision and
--    internal.approve_decision refuse a visit: it has its own steps.
-- 5. internal.unavailable_viewing_hours also counts the hour of a visit.
-- 6. internal.posting_route_ban_effect, internal.close_account_evidence and
--    internal.erase_closed_account end a visit.
-- 7. internal.frontend_privacy_export_data has one more dataset.
-- 8. internal.posting_route_retention_step, internal.retention_posting_routes and
--    internal.claim_evidence_cleanup: the keeping periods of the new records.
-- 9. internal.review_posting_route_block_release: a fingerprint found to be wrong
--    is removed from the visit it came from too.
-- 10. internal.retention_verification waits until the visits of an account are gone.
-- The view private.frontend_staff_nonpayment_audit_events also lists what staff did on a visit.
--
-- ORDER: after 20270102090000_posting_route_stops.sql; apply first, then merge.
-- The live website works with it unchanged.
-- It refuses with 55000 unless every function it replaces, and those listed that
-- it calls, has its reviewed body, owner, security mode, volatility, search path
-- and grants, and the tables and the view are as reviewed, or all of this update
-- is present, unchanged. The first run also refuses when an approval exists or a
-- route is open. So it may be run again, but never over a later change.
-- Read-only preflight: ../preflight/20270102120000_shop_visit_cases.check.sql.
-- Rollback: ../rollback/20270102120000_shop_visit_cases.down.sql.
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
      ('internal.review_posting_route_block_release(uuid,timestamp with time zone,boolean)'),
      ('internal.retention_verification(integer)'),
      ('internal.claim_evidence_case(uuid)'),
      ('internal.propose_decision(uuid,integer,text,jsonb)'),
      ('internal.approve_decision(uuid)'),
      ('internal.close_account_evidence(uuid)'),
      ('internal.erase_closed_account(uuid,text)'),
      ('internal.posting_route_ban_effect()'),
      ('internal.unavailable_viewing_hours(uuid,uuid,uuid,boolean)'),
      ('internal.claim_evidence_cleanup(integer)'),
      ('internal.frontend_privacy_export_data(uuid)'),
      ('internal.posting_route_retention_step(text,uuid,uuid)'),
      ('internal.retention_posting_routes(integer)'),
      ('internal.end_posting_route_case(uuid,text,text,uuid)'),
      ('internal.clear_posting_route_case(uuid)'),
      ('internal.posting_route_artifact_guard()')
    ) v(signature) where to_regprocedure(v.signature) is not null loop
    if (select p.proisstrict from pg_proc p where p.oid=fn.signature) then
      raise exception 'shop visit cases precondition: the settings or grants of % were changed',fn.signature using errcode='55000';
    end if;
    execute format('alter function %s called on null input',fn.signature);
  end loop;
  for fn in select * from (values
      ('internal.review_posting_route_block_release(uuid,timestamp with time zone,boolean)','cd103d4e1d5613b086fb40a95a203897','0e7771d8094583b0a43ad92475477422',false,'','vv'),
      ('internal.retention_verification(integer)','52696e048717f2dccc9b70a6a0d59d01','c6a328edc2222d3a32d92d9a15384c7c',true,'','vv'),
      ('internal.claim_evidence_case(uuid)','19bc119ca81fe40c94507b5050f4b034','16c02132ab9c45802261f817bd3ded63',true,'authenticated','vv'),
      ('internal.propose_decision(uuid,integer,text,jsonb)','14c5db672f2151a86ad769d3629df3ce','a32160006d04318f81577dd631226410',true,'authenticated','vv'),
      ('internal.approve_decision(uuid)','eeedd892b235596c972fcaa0b4d1e427','b9560ff63ca89245d52566b9761e586a',true,'authenticated','vv'),
      ('internal.close_account_evidence(uuid)','a9fbef0825c04103752b3a03de07a913','14cddbd20dffb2fc4a2266709aafcdbf',true,'service_role','vv'),
      ('internal.erase_closed_account(uuid,text)','691c89da634c47d97de82ecd18bed619','482129464aa920777e9d6c171cd84a8a',true,'','vv'),
      ('internal.posting_route_ban_effect()','640f6811e60dbd804feb8ea7f69cde7b','818d6a4c7b316e3ba4966031db5d2fd1',false,'','vv'),
      ('internal.unavailable_viewing_hours(uuid,uuid,uuid,boolean)','e673c37cf0cc60101f3ee71dd26faac1','12f2f09ad8f1600f97d81ff4f5851a62',false,'','ss'),
      ('internal.claim_evidence_cleanup(integer)','cbf7f8505087f2807fae496d2d5c6b59','aa8e155773df5696a407ec17f36f8baf',true,'service_role','vv'),
      ('internal.frontend_privacy_export_data(uuid)','d2788d0a0105a4454ed96bdd4f02a748','9d15d6d44c95ab482f8d17a01139acdf',false,'','ss'),
      ('internal.posting_route_retention_step(text,uuid,uuid)','5b87a84d7b23ea944388722e63e4d2cc','6df82ee67e9e65ec651a9b945dd0dfbb',false,'','vv'),
      ('internal.retention_posting_routes(integer)','608df4b35bc73ddafded910ddde68ea4','7cd84a914a7af7f866dafe93bd5c6c05',false,'','vv'),
      ('internal.staff_actor(text)','269f0871f156f57c029cedcab72f6c3f','269f0871f156f57c029cedcab72f6c3f',true,'','vv'),
      ('internal.append_only_guard()','dfac5657b00f4d86a399e04e44d2ea59','dfac5657b00f4d86a399e04e44d2ea59',false,'','vv'),
      ('internal.lock_evidence_subject(uuid)','3ef77cf81542607c0ba91f6687255f01','3ef77cf81542607c0ba91f6687255f01',false,'','vv'),
      ('internal.posting_route_kept(uuid)','2b545169498afd3a5a4c4dc4a10b4800','2b545169498afd3a5a4c4dc4a10b4800',false,'','ss'),
      ('internal.end_posting_route(uuid,text)','ce6f228ce471c722e8c4eb5c9839dbc2','ce6f228ce471c722e8c4eb5c9839dbc2',false,'','vv'),
      ('internal.run_retention(integer)','d723bf1af2c45713feba924693ac28df','d723bf1af2c45713feba924693ac28df',true,'service_role','vv'),
      ('internal.end_posting_route_case(uuid,text,text,uuid)',null::text,'8bcee1063dc20bc7779e2d7cfd12d0dd',false,'','vv'),
      ('internal.clear_posting_route_case(uuid)',null::text,'e48b64eab1c3fdfba2aeb230d2327be8',false,'','vv'),
      ('internal.posting_route_artifact_guard()',null::text,'fd7c775a9d130cde06896e99ba976bc4',false,'','vv')
    ) v(signature,reviewed,applied,definer,member,volatility) loop
    select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p where p.oid=to_regprocedure(fn.signature);
    waiting:=waiting and body is not distinct from fn.reviewed;
    done:=done and body is not distinct from fn.applied;
    if body is distinct from fn.reviewed and body is distinct from fn.applied then
      raise exception 'shop visit cases precondition: % is not the reviewed body (%)',fn.signature,coalesce(body,'missing') using errcode='55000';
    end if;
    -- "create or replace" and the grants below would put these back silently.
    if body is not null and (not exists(select 1 from pg_proc p where p.oid=to_regprocedure(fn.signature)
        and pg_get_userbyid(p.proowner)='postgres' and p.prosecdef=fn.definer and not p.proisstrict
        and p.provolatile=substr(fn.volatility,case when md5(replace(p.prosrc,E'\r\n',E'\n'))=fn.applied then 2 else 1 end,1)::"char"
        and p.proconfig=array['search_path=pg_catalog'])
      or exists(select 1 from (values('anon'),('authenticated'),('service_role')) r(role)
        where has_function_privilege(r.role,to_regprocedure(fn.signature),'execute') <> (fn.member=r.role)
          or has_function_privilege(r.role,to_regprocedure(fn.signature),'execute with grant option'))) then
      raise exception 'shop visit cases precondition: the settings or grants of % were changed',fn.signature using errcode='55000';
    end if;
  end loop;
  tables:=(select md5(string_agg(x.line,E'\n' order by x.line collate "C")) from (
      select 'column '||c.relname||'.'||a.attname||' '||format_type(a.atttypid,a.atttypmod)||' '||a.attnotnull||' '||coalesce(pg_get_expr(d.adbin,d.adrelid),'') as line
        from pg_class c join pg_attribute a on a.attrelid=c.oid and a.attnum>0 and not a.attisdropped
          left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
        where c.relnamespace='private'::regnamespace and c.relname in ('posting_route_cases','posting_route_case_people','posting_route_case_codes','posting_route_case_entries','posting_route_case_photos','posting_route_case_calls','posting_route_case_events','evidence_cases','evidence_artifacts','posting_route_settings') and c.relkind='r'
      union all select 'table '||c.relname||' '||c.relrowsecurity||' '||pg_get_userbyid(c.relowner)||' '||
          exists(select 1 from unnest(array['anon','authenticated','service_role']) r(role) where has_any_column_privilege(r.role,c.oid,'select,insert,update,references')
            or has_table_privilege(r.role,c.oid,'delete,truncate,trigger'))
        from pg_class c where c.relnamespace='private'::regnamespace and c.relname in ('posting_route_cases','posting_route_case_people','posting_route_case_codes','posting_route_case_entries','posting_route_case_photos','posting_route_case_calls','posting_route_case_events','evidence_cases','evidence_artifacts','posting_route_settings','frontend_staff_nonpayment_audit_events') and c.relkind in ('r','v')
      union all select 'constraint '||k.conname||' '||k.convalidated||' '||pg_get_constraintdef(k.oid) from pg_constraint k
        where k.conrelid in (select c.oid from pg_class c where c.relnamespace='private'::regnamespace and c.relname in ('posting_route_cases','posting_route_case_people','posting_route_case_codes','posting_route_case_entries','posting_route_case_photos','posting_route_case_calls','posting_route_case_events','evidence_cases','evidence_artifacts','posting_route_settings')) and k.contype<>'n'
      union all select 'index '||pg_get_indexdef(i.indexrelid)||' '||i.indisvalid from pg_index i
        where i.indrelid in (select c.oid from pg_class c where c.relnamespace='private'::regnamespace and c.relname in ('posting_route_cases','posting_route_case_people','posting_route_case_codes','posting_route_case_entries','posting_route_case_photos','posting_route_case_calls','posting_route_case_events','evidence_cases','evidence_artifacts','posting_route_settings'))
      union all select 'trigger '||t.tgenabled::text||' '||pg_get_triggerdef(t.oid) from pg_trigger t join pg_class c on c.oid=t.tgrelid
        where not t.tgisinternal and c.relnamespace='private'::regnamespace and c.relname in ('posting_route_cases','posting_route_case_people','posting_route_case_codes','posting_route_case_entries','posting_route_case_photos','posting_route_case_calls','posting_route_case_events','evidence_cases','evidence_artifacts','posting_route_settings')
      union all select 'view '||coalesce(array_to_string(c.reloptions,','),'')||' '||pg_get_viewdef(c.oid) from pg_class c
        where c.relnamespace='private'::regnamespace and c.relname='frontend_staff_nonpayment_audit_events') x);
  if waiting then
    if tables is distinct from '15b523d893ac47fab9094ed98fb9c9b8' then
      raise exception 'shop visit cases precondition: a table or the view is not as reviewed (%)',tables using errcode='55000'; end if;
    if exists(select 1 from private.posting_route_permissions) or exists(select 1 from private.posting_route_settings s where s.mode<>'off') then
      raise exception 'shop visit cases precondition: an approval exists or a route is open' using errcode='55000'; end if;
  elsif not done or tables is distinct from '6e63036ddc872356b29cfcebe9b44e54' then
    raise exception 'shop visit cases precondition: only part of this update is present, or it was changed (%)',coalesce(tables,'missing') using errcode='55000';
  end if;
end$$;

alter table private.evidence_cases drop constraint evidence_cases_kind_check;
alter table private.evidence_cases add constraint evidence_cases_kind_check
  check (kind in ('kyc','business','restriction','registration','posting_route'));
alter table private.evidence_artifacts drop constraint evidence_artifacts_purpose_check;
alter table private.evidence_artifacts add constraint evidence_artifacts_purpose_check
  check (purpose in ('id_front','id_back','selfie','proof_of_address','registration','business_visit_photo','business_reply_attachment','route_visit_photo'));

create table if not exists private.posting_route_cases (
  id uuid primary key,
  owner_id uuid not null,
  route text not null default 'shop_visit' check (route='shop_visit'),
  state text not null default 'invited'
    check (state in ('invited','drafting','booked','visited','calling','approved','refused','expired','cancelled')),
  version integer not null default 1 check (version>0),
  invited_by uuid not null references auth.users(id) on delete restrict,
  visitor_id uuid references auth.users(id) on delete restrict,
  visit_at timestamptz check (visit_at is null or (isfinite(visit_at) and visit_at=date_trunc('hour',visit_at))),
  details jsonb check (details is null or jsonb_typeof(details)='object'),
  details_frozen_at timestamptz,
  consent_version text check (consent_version ~ '^[a-z0-9][a-z0-9-]{0,39}$'),
  consent_at timestamptz,
  identity_hmac text check (identity_hmac ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'),
  -- The word the visitor shows in every photo.
  visit_word text check (visit_word ~ '^[A-Z]{3,12} [0-9]{4}$'),
  confirmed_name text check (confirmed_name=btrim(confirmed_name) and char_length(confirmed_name) between 2 and 200 and confirmed_name !~ '[[:cntrl:]]'),
  report jsonb check (report is null or jsonb_typeof(report)='object'),
  reported_at timestamptz,
  renewal_of uuid references private.posting_route_cases(id) on delete set null,
  permission_id uuid references private.posting_route_permissions(id) on delete set null,
  invited_at timestamptz not null default statement_timestamp(),
  expires_at timestamptz not null default statement_timestamp()+interval '30 days',
  ended_at timestamptz,
  end_code text check (end_code ~ '^[a-z0-9_]{1,80}$'),
  cleared_at timestamptz,
  constraint posting_route_cases_case_fkey foreign key (id,owner_id) references private.evidence_cases(id,subject_id) on delete cascade,
  constraint posting_route_cases_end_check check ((state in ('approved','refused','expired','cancelled'))=(ended_at is not null)
    and (ended_at is null)=(end_code is null)),
  constraint posting_route_cases_people_check check (invited_by<>owner_id and visitor_id is distinct from owner_id and visitor_id is distinct from invited_by),
  constraint posting_route_cases_consent_check check ((consent_at is null)=(consent_version is null)),
  constraint posting_route_cases_reported_check check ((report is null)=(reported_at is null) or cleared_at is not null),
  constraint posting_route_cases_frozen_check check (details_frozen_at is null or details is not null or cleared_at is not null),
  constraint posting_route_cases_clear_check check (cleared_at is null or (ended_at is not null and details is null and identity_hmac is null
    and confirmed_name is null and visit_word is null and report is null)),
  constraint posting_route_cases_term_check check (isfinite(expires_at) and expires_at>invited_at)
);
create unique index if not exists posting_route_cases_owner_open_idx on private.posting_route_cases(owner_id) where ended_at is null;
create index if not exists posting_route_cases_owner_idx on private.posting_route_cases(owner_id);
create index if not exists posting_route_cases_invited_by_idx on private.posting_route_cases(invited_by);
create index if not exists posting_route_cases_visitor_idx on private.posting_route_cases(visitor_id,visit_at);
create index if not exists posting_route_cases_renewal_idx on private.posting_route_cases(renewal_of);
create index if not exists posting_route_cases_permission_idx on private.posting_route_cases(permission_id);

-- Everyone who ever acted on a case, in one group for good.
create table if not exists private.posting_route_case_people (
  case_id uuid not null references private.posting_route_cases(id) on delete cascade,
  staff_id uuid not null references auth.users(id) on delete restrict,
  side text not null check (side in ('gathering','oversight')),
  added_at timestamptz not null default clock_timestamp(),
  primary key (case_id,staff_id)
);
create index if not exists posting_route_case_people_staff_idx on private.posting_route_case_people(staff_id);

-- The code shown at the shop, as a digest.
create table if not exists private.posting_route_case_codes (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references private.posting_route_cases(id) on delete cascade,
  case_version integer not null,
  visitor_id uuid not null references auth.users(id) on delete cascade,
  owner_session uuid not null,
  visitor_session uuid,
  digest text not null check (digest ~ '^[0-9a-f]{64}$'),
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  used_at timestamptz,
  constraint posting_route_case_codes_term_check check (expires_at>created_at and expires_at<=created_at+interval '15 minutes'),
  constraint posting_route_case_codes_use_check check ((used_at is null)=(visitor_session is null))
);
create unique index if not exists posting_route_case_codes_case_idx on private.posting_route_case_codes(case_id);
create index if not exists posting_route_case_codes_visitor_idx on private.posting_route_case_codes(visitor_id);

-- One side's entry, waiting for the other's: a fingerprint, never the number.
create table if not exists private.posting_route_case_entries (
  case_id uuid not null references private.posting_route_cases(id) on delete cascade,
  side text not null check (side in ('owner','visitor')),
  case_version integer not null,
  code_id uuid not null references private.posting_route_case_codes(id) on delete cascade,
  session_id uuid not null,
  identity_hmac text not null check (identity_hmac ~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$'),
  expires_at timestamptz not null,
  primary key (case_id,side)
);
create index if not exists posting_route_case_entries_code_idx on private.posting_route_case_entries(code_id);

create table if not exists private.posting_route_case_photos (
  artifact_id uuid primary key references private.evidence_artifacts(id) on delete cascade,
  case_id uuid not null references private.posting_route_cases(id) on delete cascade,
  case_version integer not null,
  visitor_id uuid not null references auth.users(id) on delete restrict,
  content_digest text not null check (content_digest ~ '^[0-9a-f]{64}$'),
  mime text not null check (mime in ('image/jpeg','image/png','image/webp')),
  owner_shown boolean not null default false,
  latitude numeric(7,5) check (latitude between -90 and 90),
  longitude numeric(8,5) check (longitude between -180 and 180),
  created_at timestamptz not null default clock_timestamp(),
  unique (case_id,content_digest)
);
create index if not exists posting_route_case_photos_visitor_idx on private.posting_route_case_photos(visitor_id);

create table if not exists private.posting_route_case_calls (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references private.posting_route_cases(id) on delete cascade,
  kind text not null check (kind in ('number','video')),
  caller_id uuid not null references auth.users(id) on delete restrict,
  confirmed boolean not null,
  source text check (char_length(source) between 3 and 300),
  called_at timestamptz not null default clock_timestamp()
);
create index if not exists posting_route_case_calls_case_idx on private.posting_route_case_calls(case_id);
create index if not exists posting_route_case_calls_caller_idx on private.posting_route_case_calls(caller_id);

-- Who did what and when: no reasons about other people, no values.
create table if not exists private.posting_route_case_events (
  id uuid primary key default gen_random_uuid(),
  case_id uuid not null references private.posting_route_cases(id) on delete cascade,
  event text not null check (event in ('invited','details_saved','booked','rebooked','visitor_chosen','visitor_confirmed','code_shown','code_used',
    'code_refused','id_matched','id_mismatch','id_conflict','photo_added','photo_removed','photo_viewed','reported','visitor_refused','call_recorded',
    'approved','refused','expired','cancelled')),
  actor_id uuid references auth.users(id) on delete restrict,
  artifact_id uuid,
  created_at timestamptz not null default clock_timestamp(),
  constraint posting_route_case_events_actor_check check (actor_id is not null or event in ('expired','cancelled','refused')),
  constraint posting_route_case_events_photo_check check ((event like 'photo%')=(artifact_id is not null))
);
create index if not exists posting_route_case_events_case_idx on private.posting_route_case_events(case_id,created_at);
create index if not exists posting_route_case_events_actor_idx on private.posting_route_case_events(actor_id);

do $rights$
declare t text;
begin
  foreach t in array array['cases','case_people','case_codes','case_entries','case_photos','case_calls','case_events'] loop
    execute format('alter table private.%I enable row level security','posting_route_'||t);
    execute format('revoke all on private.%I from public,anon,authenticated,service_role','posting_route_'||t);
  end loop;
end;
$rights$;

CREATE OR REPLACE FUNCTION internal.end_posting_route_case(p_case uuid, p_state text, p_code text, p_actor uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare x private.posting_route_cases; now_at timestamptz; keep interval;
begin
  if p_state is null or p_state not in('approved','refused','expired','cancelled') then
    raise exception 'unknown end of a case' using errcode='22023'; end if;
  select * into x from private.posting_route_cases c where c.id=p_case for update;
  if not found or x.ended_at is not null then return false; end if;
  now_at:=clock_timestamp(); keep:=case when p_state='approved' then interval '90 days' else interval '30 days' end;
  delete from private.posting_route_case_entries e where e.case_id=x.id;
  delete from private.posting_route_case_codes c where c.case_id=x.id;
  update private.posting_route_cases c set state=p_state,end_code=p_code,ended_at=now_at,version=c.version+1 where c.id=x.id;
  insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,p_state,p_actor);
  -- Closed, not decided: a decision would cut the photos of an approval short.
  update private.evidence_cases e set status='closed',claimed_by=null,claim_expires_at=null,claim_nonce=null,
    version=least(e.version::bigint+1,2147483647)::integer where e.id=x.id and e.status='open';
  update private.evidence_artifacts a set retain_until=least(coalesce(a.retain_until,'infinity'::timestamptz),now_at+keep)
    where a.case_id=x.id and a.state in('uploaded','clean','rejected');
  return true;
end;
$function$;
alter function internal.end_posting_route_case(uuid,text,text,uuid) owner to postgres;
revoke all on function internal.end_posting_route_case(uuid,text,text,uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.clear_posting_route_case(p_case uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  update private.posting_route_cases c set details=null,identity_hmac=null,confirmed_name=null,visit_word=null,report=null,cleared_at=clock_timestamp()
    where c.id=p_case and c.ended_at is not null and c.cleared_at is null;
  if not found then return false; end if;
  delete from private.posting_route_case_calls k where k.case_id=p_case;
  update private.posting_route_case_photos p set latitude=null,longitude=null where p.case_id=p_case;
  return true;
end;
$function$;
alter function internal.clear_posting_route_case(uuid) owner to postgres;
revoke all on function internal.clear_posting_route_case(uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.posting_route_artifact_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if (new.purpose='route_visit_photo') is distinct from
    exists(select 1 from private.evidence_cases c where c.id=new.case_id and c.kind='posting_route') then
    raise exception 'this file does not belong to this case' using errcode='23514'; end if;
  return new;
end;
$function$;
alter function internal.posting_route_artifact_guard() owner to postgres;
revoke all on function internal.posting_route_artifact_guard() from public, anon, authenticated, service_role;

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
      where i.owner_id=b.owner_id and i.identity_hmac=b.value and i.corrected_at is null;
    -- Nor does the shop visit it came from: a later ban may not use it again.
    update private.posting_route_cases c set identity_hmac=null where c.owner_id=b.owner_id and c.identity_hmac=b.value; end if;
  return jsonb_build_object('block_id',b.id,'status','released','still_blocked',
    internal.posting_route_blocked(b.kind,b.value) or (b.kind='phone' and internal.phone_number_banned(b.value))
      or (b.kind='identity' and exists(select 1 from private.banned_identities x where x.identity_hmac=b.value and x.retain_until>now_at)));
end;
$function$;
alter function internal.review_posting_route_block_release(uuid,timestamp with time zone,boolean) owner to postgres;
revoke all on function internal.review_posting_route_block_release(uuid,timestamp with time zone,boolean) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.retention_verification(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare candidate record; numbers integer:=0; challenges integer; proofs integer; localities integer;
  acceptances integer; signup_acceptances integer; choice_events integer; histories integer:=0; cases uuid[];
  attempt_names integer; checks integer; ask_reasons integer; disclosures integer; mode_events integer; overdue integer;
  return_reasons integer; business_details integer:=0; business_checks integer:=0; business_check private.frontend_business_checks;
  changed boolean; clear_details boolean;
begin
  delete from private.account_companies where check_id in
    (select check_id from private.account_companies where expires_at<=statement_timestamp() order by expires_at limit p_limit);
  -- Close abandoned applications as well as partial uploads. The cleanup
  -- worker handles file deletion independently of this housekeeping run.
  for candidate in select x.id,x.owner_id from private.frontend_business_checks x
    where x.kind='cipc' and x.decided_at is null and x.created_at<=statement_timestamp()-interval '30 days'
      and not internal.evidence_fraud_held(x.id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=x.owner_id and h.released_at is null)
    order by x.created_at limit p_limit
  loop
    if not pg_try_advisory_xact_lock(hashtextextended(candidate.owner_id::text,2408)) then continue;end if;
    if internal.evidence_fraud_held(candidate.id) or exists(select 1 from private.legal_holds where subject_id=candidate.owner_id and released_at is null) then continue;end if;
    update private.frontend_business_checks set status='rejected',reason_code='documents_expired',
      review_note='The 30-day review period ended. Please send a fresh application.',
      updated_at=statement_timestamp(),decided_at=statement_timestamp() where id=candidate.id and decided_at is null;
    if found then
      update private.evidence_cases set status='closed',claimed_by=null,claim_expires_at=null,claim_nonce=null,version=version+1 where id=candidate.id;
      update private.evidence_artifacts set retain_until=least(retain_until,statement_timestamp()) where case_id=candidate.id and state='clean';
      delete from private.frontend_cipc_documents where check_id=candidate.id;
    end if;
  end loop;
  -- The encrypted ID number goes with the selfie: once the selfie is deleted
  -- or due, unless its identity record is kept (internal.identity_record_kept).
  for candidate in
    select s.id,s.owner_id,s.case_id from private.verification_identity_submissions s
      join private.evidence_artifacts a on a.id=s.selfie_artifact_id
    where s.number_erased_at is null
      and (a.state in('cleanup_required','deleted') or a.retain_until<=statement_timestamp())
      and not internal.identity_record_kept(s.id)
      and not internal.evidence_fraud_held(s.case_id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=s.owner_id and h.released_at is null)
    order by s.owner_id,s.id limit p_limit
  loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(candidate.owner_id::text,2408)) then continue; end if;
    update private.verification_identity_submissions
      set number_ciphertext=null,number_iv=null,number_tag=null,number_erased_at=statement_timestamp()
    where id=candidate.id and number_erased_at is null
      and exists(select 1 from private.evidence_artifacts a where a.id=selfie_artifact_id
        and (a.state in('cleanup_required','deleted') or a.retain_until<=statement_timestamp()))
      and not internal.identity_record_kept(candidate.id)
      and not internal.evidence_fraud_held(candidate.case_id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=candidate.owner_id and h.released_at is null);
    if found then numbers:=numbers+1; end if;
  end loop;

  -- A failed attempt keeps only its fingerprint: the names it was made with go
  -- once its ID number is erased.
  delete from private.identity_submission_names where submission_id in(select s.id
    from private.verification_identity_submissions s join private.identity_submission_names n on n.submission_id=s.id
    where s.number_erased_at is not null
      and not exists(select 1 from private.accepted_identity_facts f where f.submission_id=s.id)
      and not internal.evidence_fraud_held(s.case_id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=s.owner_id and h.released_at is null)
    order by s.number_erased_at,s.id limit p_limit);
  get diagnostics attempt_names=row_count;

  -- A check that did not lead to an accepted identity goes 7 days after it
  -- finished (the spending guard counts 7 days), once the partner's copy is
  -- deleted and no person is still to decide it, with its "ask a person"
  -- reason.
  delete from private.identity_checks where id in(select k.id from private.identity_checks k
    where k.status<>'started' and k.finished_at<statement_timestamp()-interval '7 days'
      and (k.session_id is null or k.provider_deleted_at is not null)
      and not exists(select 1 from private.accepted_identity_facts f where f.submission_id=k.submission_id)
      and not internal.identity_submission_waiting(k.submission_id)
      and not internal.evidence_fraud_held(k.case_id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=k.owner_id and h.released_at is null)
    order by k.finished_at,k.id limit p_limit for update skip locked);
  get diagnostics checks=row_count;

  -- A closed account's "ask a person" reasons go with its selfie, 90 days
  -- after closure.
  update private.identity_checks set ask_reason=null where id in(select k.id from private.identity_checks k
    join private.account_closures x on x.user_id=k.owner_id
    where k.ask_reason is not null and x.evidence_delete_after<=statement_timestamp()
      and not internal.evidence_fraud_held(k.case_id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=k.owner_id and h.released_at is null)
    order by x.closed_at,k.id limit p_limit for update of k skip locked);
  get diagnostics ask_reasons=row_count;

  -- Revoked phone proofs go 30 days after revocation, except the numbers an
  -- account with an accepted identity had verified when it closed: those stay
  -- with its identity record for the five-year sweep below.
  delete from private.verification_phone_proofs where id in(select p.id from private.verification_phone_proofs p
    where p.revoked_at<statement_timestamp()-interval '30 days'
      and not (exists(select 1 from private.account_closures x where x.user_id=p.owner_id and p.revoked_at>=x.closed_at)
        and exists(select 1 from private.accepted_identity_facts f where f.owner_id=p.owner_id))
    order by p.revoked_at limit p_limit for update skip locked);
  get diagnostics proofs=row_count;
  delete from private.verification_phone_challenges where id in(select c.id from private.verification_phone_challenges c
    where c.expires_at<statement_timestamp()-interval '24 hours'
      and not exists(select 1 from private.verification_phone_proofs p where p.challenge_id=c.id)
    order by c.expires_at limit p_limit for update skip locked);
  get diagnostics challenges=row_count;

  -- Thirty days after closure: home area and the consent records go
  -- (posting-terms acceptances, the sign-up Terms acceptance and the
  -- communication choice history, together). Each batch takes the oldest
  -- closed accounts that still hold such rows, so the sweep never stalls on
  -- accounts already cleared.
  -- The place waits while a legal hold or a fraud hold is open; fraud hold
  -- writers take the account's lock, so it is checked again under it.
  localities:=0;
  for candidate in
    select x.user_id from private.account_closures x
    where x.closed_at<statement_timestamp()-interval '30 days'
      and not exists(select 1 from private.legal_holds h where h.subject_id=x.user_id and h.released_at is null)
      and not exists(select 1 from private.evidence_cases c join private.evidence_fraud_holds h on h.case_id=c.id
        where c.subject_id=x.user_id and h.closed_at is null)
      and exists(select 1 from private.verification_localities l where l.owner_id=x.user_id)
    order by x.closed_at limit p_limit
  loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(candidate.user_id::text,2408)) then continue; end if;
    delete from private.verification_localities l where l.owner_id=candidate.user_id
      and not exists(select 1 from private.legal_holds h where h.subject_id=candidate.user_id and h.released_at is null)
      and not exists(select 1 from private.evidence_cases c join private.evidence_fraud_holds h on h.case_id=c.id
        where c.subject_id=candidate.user_id and h.closed_at is null);
    if found then localities:=localities+1; end if;
  end loop;
  delete from private.posting_terms_acceptances where owner_id in(select x.user_id from private.account_closures x
    where x.closed_at<statement_timestamp()-interval '30 days'
      and not exists(select 1 from private.legal_holds h where h.subject_id=x.user_id and h.released_at is null)
      and exists(select 1 from private.posting_terms_acceptances a where a.owner_id=x.user_id)
    order by x.closed_at limit p_limit);
  get diagnostics acceptances=row_count;
  delete from private.signup_terms_acceptances where account_id in(select x.user_id from private.account_closures x
    where x.closed_at<statement_timestamp()-interval '30 days'
      and not exists(select 1 from private.legal_holds h where h.subject_id=x.user_id and h.released_at is null)
      and exists(select 1 from private.signup_terms_acceptances a where a.account_id=x.user_id)
    order by x.closed_at limit p_limit);
  get diagnostics signup_acceptances=row_count;
  delete from private.communication_choice_events where account_id in(select x.user_id from private.account_closures x
    where x.closed_at<statement_timestamp()-interval '30 days'
      and not exists(select 1 from private.legal_holds h where h.subject_id=x.user_id and h.released_at is null)
      and exists(select 1 from private.communication_choice_events e where e.account_id=x.user_id)
    order by x.closed_at limit p_limit);
  get diagnostics choice_events=row_count;

  -- Reasons for returning an ID: 12 months after the return, unless a hold
  -- keeps them. Before the five-year sweep below: a kept return would stop
  -- its case from being deleted (the foreign key restricts).
  delete from private.verification_return_requests where id in(select r.id from private.verification_return_requests r
    join private.evidence_cases c on c.id=r.case_id
    where r.created_at<statement_timestamp()-interval '12 months'
      and not internal.evidence_fraud_held(r.case_id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=c.subject_id and h.released_at is null)
    order by r.created_at limit p_limit for update of r skip locked);
  get diagnostics return_reasons=row_count;

  -- Business checks, as the Privacy page says. 30 days after the decision (a
  -- revocation is a later decision) the details go: the visit address, the
  -- visit report, photo locations, messages, the CIPC document records, the
  -- representative's email and the call notes. The sticker, its date and
  -- town, the outcome and the staff note stay. The check itself goes 12
  -- months after it ended (the sticker expired or was revoked, or the
  -- decision). A CIPC link sticker runs as long as its root business's
  -- sticker (frontend_current_cipc_stickers), so while it is the latest
  -- result of its business it ends when that root ends. Every reader shows
  -- the latest result of a business (approved or revoked, by decided_at then
  -- id; seen and CIPC apart), so results go oldest first: a result waits
  -- while an older one of the same business is left, and deleting one never
  -- changes what a business shows. The oldest is never kept waiting, and one
  -- that is not the latest ends at its own date, so every record goes. An
  -- open legal hold on the owner or fraud hold on the case keeps everything.
  -- A check never decided of an account closed over 30 days ago is withdrawn
  -- and its details cleared at once (222).
  for candidate in
    select x.id,x.owner_id from private.frontend_business_checks x
    where ((x.decided_at is null and exists(select 1 from private.account_closures c where c.user_id=x.owner_id
        and c.closed_at<statement_timestamp()-interval '30 days'))
      or (x.decided_at is not null
      and (greatest(coalesce(x.revoked_at,x.expires_at,x.decided_at),case when x.kind='cipc_link' then
          (select coalesce(root.revoked_at,root.expires_at) from private.frontend_cipc_latest_result l
            join private.frontend_cipc_latest_result root on root.business_id=l.linked_business_id and root.owner_id=l.owner_id
              and root.kind='cipc' and root.registration_number=l.registration_number
            where l.business_id=x.business_id and l.id=x.id and l.status='approved') end)<statement_timestamp()-interval '12 months'
          and (not (x.status='approved' or x.revoked_at is not null)
            or not exists(select 1 from private.frontend_business_checks o where o.business_id=x.business_id
              and (o.kind='seen')=(x.kind='seen') and (o.status='approved' or o.revoked_at is not null)
              and (o.decided_at,o.id)<(x.decided_at,x.id)))
        or (coalesce(x.revoked_at,x.decided_at)<statement_timestamp()-interval '30 days'
          and (x.visit_address is not null or x.visit_report is not null
            or exists(select 1 from private.frontend_business_seen_photos p where p.check_id=x.id
              and (p.latitude is not null or p.longitude is not null))
            or exists(select 1 from private.frontend_business_check_messages m where m.check_id=x.id)
            or exists(select 1 from private.frontend_cipc_documents d where d.check_id=x.id)
            or exists(select 1 from private.frontend_cipc_reviews r where r.check_id=x.id
              and (r.representative_email is not null or r.callback_record is not null)))))))
      and not internal.evidence_fraud_held(x.id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=x.owner_id and h.released_at is null)
    order by x.decided_at,x.id limit p_limit
  loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(candidate.owner_id::text,2408)) then continue; end if;
    -- Revocations and hold writers take the same lock: read the check and the
    -- holds again under it.
    select * into business_check from private.frontend_business_checks x where x.id=candidate.id;
    if not found or internal.evidence_fraud_held(candidate.id)
      or exists(select 1 from private.legal_holds h where h.subject_id=candidate.owner_id and h.released_at is null) then continue; end if;
    clear_details:=false;
    if business_check.decided_at is null then
      if not exists(select 1 from private.account_closures c where c.user_id=candidate.owner_id
          and c.closed_at<statement_timestamp()-interval '30 days') then continue; end if;
      update private.evidence_cases set status='closed',claimed_by=null,claim_expires_at=null,claim_nonce=null,version=version+1
        where id=candidate.id and status='open';
      update private.frontend_business_checks set status='withdrawn',decided_at=statement_timestamp(),updated_at=statement_timestamp()
        where id=candidate.id and decided_at is null;
      update private.evidence_artifacts set retain_until=least(coalesce(retain_until,'infinity'::timestamptz),statement_timestamp())
        where case_id=candidate.id and state='clean';
      clear_details:=true;
    elsif greatest(coalesce(business_check.revoked_at,business_check.expires_at,business_check.decided_at),
        case when business_check.kind='cipc_link' then
          (select coalesce(root.revoked_at,root.expires_at) from private.frontend_cipc_latest_result l
            join private.frontend_cipc_latest_result root on root.business_id=l.linked_business_id and root.owner_id=l.owner_id
              and root.kind='cipc' and root.registration_number=l.registration_number
            where l.business_id=business_check.business_id and l.id=business_check.id and l.status='approved') end)
        <statement_timestamp()-interval '12 months'
      and (not (business_check.status='approved' or business_check.revoked_at is not null)
        or not exists(select 1 from private.frontend_business_checks o where o.business_id=business_check.business_id
          and (o.kind='seen')=(business_check.kind='seen') and (o.status='approved' or o.revoked_at is not null)
          and (o.decided_at,o.id)<(business_check.decided_at,business_check.id))) then
      delete from private.frontend_business_checks where id=candidate.id;
      business_checks:=business_checks+1;
    else
      clear_details:=coalesce(business_check.revoked_at,business_check.decided_at)<statement_timestamp()-interval '30 days';
    end if;
    if clear_details then
      update private.frontend_business_checks set visit_address=null,visit_report=null
        where id=candidate.id and (visit_address is not null or visit_report is not null);
      changed:=found;
      update private.frontend_business_seen_photos set latitude=null,longitude=null
        where check_id=candidate.id and (latitude is not null or longitude is not null);
      changed:=changed or found;
      delete from private.frontend_business_check_messages where check_id=candidate.id;
      changed:=changed or found;
      delete from private.frontend_cipc_documents where check_id=candidate.id;
      changed:=changed or found;
      update private.frontend_cipc_reviews set representative_email=null,callback_record=null
        where check_id=candidate.id and (representative_email is not null or callback_record is not null);
      if changed or found then business_details:=business_details+1; end if;
    end if;
  end loop;

  -- Five years after closure: the verification history of the account, once
  -- every file is deleted, no ban still depends on it and the partner holds
  -- no copy of its checks.
  for candidate in
    select x.user_id from private.account_closures x
    where x.closed_at<statement_timestamp()-interval '5 years'
      -- Shop visits go first, in their own time: internal.retention_posting_routes.
      and not exists(select 1 from private.posting_route_cases v where v.owner_id=x.user_id)
      and not exists(select 1 from private.legal_holds h where h.subject_id=x.user_id and h.released_at is null)
      and not exists(select 1 from private.evidence_artifacts a where a.owner_id=x.user_id and a.state<>'deleted')
      and not exists(select 1 from private.identity_checks k where k.owner_id=x.user_id
        and k.session_id is not null and k.provider_deleted_at is null)
      and not exists(select 1 from private.decisions d join private.evidence_cases c on c.id=d.case_id
        where c.subject_id=x.user_id and (exists(select 1 from private.banned_identities b where b.decision_id=d.id)
          or exists(select 1 from private.identity_ban_bindings b where b.decision_id=d.id)))
      and (exists(select 1 from private.evidence_cases c where c.subject_id=x.user_id
          and not exists(select 1 from private.decisions d where d.case_id=c.id and d.status='approved' and d.action='restrict_account'))
        or exists(select 1 from private.verification_phone_challenges p where p.owner_id=x.user_id))
    order by x.closed_at limit p_limit
  loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(candidate.user_id::text,2408)) then continue; end if;
    -- Candidate discovery may precede other subjects' work in this batch.
    -- Recheck preservation rules under the same lock used by hold writers.
    if exists(select 1 from private.legal_holds h where h.subject_id=candidate.user_id and h.released_at is null)
      or exists(select 1 from private.posting_route_cases v where v.owner_id=candidate.user_id)
      or exists(select 1 from private.evidence_cases c join private.evidence_fraud_holds h on h.case_id=c.id
        where c.subject_id=candidate.user_id and h.closed_at is null)
      or exists(select 1 from private.evidence_artifacts a where a.owner_id=candidate.user_id and a.state<>'deleted')
      or exists(select 1 from private.identity_checks k where k.owner_id=candidate.user_id
        and k.session_id is not null and k.provider_deleted_at is null)
      or exists(select 1 from private.decisions d join private.evidence_cases c on c.id=d.case_id
        where c.subject_id=candidate.user_id and (exists(select 1 from private.banned_identities b where b.decision_id=d.id)
          or exists(select 1 from private.identity_ban_bindings b where b.decision_id=d.id))) then continue; end if;
    select coalesce(array_agg(c.id),'{}') into cases from private.evidence_cases c where c.subject_id=candidate.user_id;
    delete from private.identity_submission_names where owner_id=candidate.user_id;
    delete from private.verification_current_submissions where case_id=any(cases);
    delete from private.identity_review_proposals where submission_id in(select s.id from private.verification_identity_submissions s
      where s.owner_id=candidate.user_id) or decision_id in(select d.id from private.decisions d where d.case_id=any(cases));
    delete from private.identity_ban_proposal_requests where owner_id=candidate.user_id;
    delete from private.accepted_identity_facts where owner_id=candidate.user_id;
    delete from private.decisions where case_id=any(cases) and not (status='approved' and action='restrict_account');
    delete from private.evidence_access_log where case_id=any(cases);
    delete from private.evidence_fraud_holds where case_id=any(cases);
    delete from private.verification_identity_submissions where owner_id=candidate.user_id;
    delete from private.evidence_artifacts where owner_id=candidate.user_id;
    delete from private.verification_return_requests where case_id=any(cases);
    delete from private.evidence_cases c where c.id=any(cases) and not exists(select 1 from private.decisions d where d.case_id=c.id);
    delete from private.verification_phone_proofs where owner_id=candidate.user_id;
    delete from private.verification_phone_challenges where owner_id=candidate.user_id;
    delete from private.legal_holds where subject_id=candidate.user_id and released_at is not null;
    histories:=histories+1;
  end loop;

  -- Authority-request logs: deleted 5 years after the search once every
  -- named account is gone and none has an open legal hold (a search that
  -- named nobody: 5 years after the search). An account is gone when it
  -- closed more than 5 years ago, or when its Auth user no longer exists and
  -- no erasure record is left either (the erasure record, kept 5 years after
  -- the erasure, otherwise dates the closure).
  delete from private.identity_disclosures where id in(select d.id from private.identity_disclosures d
    where d.opened_at<statement_timestamp()-interval '5 years'
      and coalesce((select bool_and((exists(select 1 from private.account_closures x where x.user_id=a.id
            and x.closed_at<statement_timestamp()-interval '5 years')
          or exists(select 1 from private.account_erasures e where e.user_id=a.id
            and e.closed_at<statement_timestamp()-interval '5 years')
          or (not exists(select 1 from auth.users u where u.id=a.id)
            and not exists(select 1 from private.account_erasures e where e.user_id=a.id)))
          and not exists(select 1 from private.legal_holds h where h.subject_id=a.id and h.released_at is null))
        from unnest(d.subject_ids) a(id)),true)
    order by d.opened_at,d.id limit p_limit for update skip locked);
  get diagnostics disclosures=row_count;
  -- The automatic ID check setting's change log: 5 years.
  delete from private.identity_check_mode_events where id in(select e.id from private.identity_check_mode_events e
    where e.changed_at<statement_timestamp()-interval '5 years'
    order by e.changed_at,e.id limit p_limit for update skip locked);
  get diagnostics mode_events=row_count;
  -- Overdue partner deletions (holds excepted): a stalled or failing deletion
  -- job shows here. Counted from dates the deletion job does not move (each
  -- claim pushes provider_delete_due 5 minutes ahead): a day after the 30
  -- days from the acceptance, otherwise 32 days after the check finished;
  -- and only while the deletion is due (a claim's lease is at most 5 minutes
  -- ahead) or, after an acceptance, never scheduled. A check waiting for a
  -- person has no due date and is not counted.
  select count(*) into overdue from private.identity_checks k
    cross join lateral (select max(f.reviewed_at) as accepted_at from private.accepted_identity_facts f
      where f.submission_id=k.submission_id) f
    where k.session_id is not null and k.provider_deleted_at is null
      and (k.provider_delete_due<=statement_timestamp()+interval '5 minutes'
        or (k.provider_delete_due is null and f.accepted_at is not null))
      and coalesce(f.accepted_at+interval '31 days',k.finished_at+interval '32 days')<statement_timestamp()
      and not exists(select 1 from private.legal_holds h where h.subject_id=k.owner_id and h.released_at is null)
      and not internal.evidence_fraud_held(k.case_id);

  return jsonb_build_object('identity_numbers_erased',numbers,'phone_proofs',proofs,'phone_challenges',challenges,
    'closed_account_localities',localities,'closed_account_terms_acceptances',acceptances,
    'closed_account_signup_terms',signup_acceptances,'closed_account_communication_choices',choice_events,
    'closed_account_verification_histories',histories,'failed_attempt_names',attempt_names,
    'identity_checks',checks,'closed_account_ask_reasons',ask_reasons,'identity_disclosures',disclosures,
    'identity_check_mode_events',mode_events,'overdue_partner_deletions',overdue,'return_reasons',return_reasons,
    'business_check_details',business_details,'business_checks',business_checks);
end;
$function$;
alter function internal.retention_verification(integer) owner to postgres;
revoke all on function internal.retention_verification(integer) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.claim_evidence_case(p_case_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.staff_actor('case:claim'); c private.evidence_cases; subject uuid;
begin
  select e.subject_id into subject from private.evidence_cases e where e.id=p_case_id;
  if not found then raise exception 'case not open' using errcode='22023'; end if;
  perform internal.lock_evidence_subject(subject);
  select * into c from private.evidence_cases e where e.id = p_case_id and e.status = 'open' for update;
  if not found then raise exception 'case not open' using errcode = '22023'; end if;
  actor:=internal.staff_actor('case:claim');
  if c.kind='posting_route' then
    raise exception 'a shop visit has its own steps' using errcode='PT409',detail='posting_route_case'; end if;
  if c.kind='business' and exists(select 1 from private.frontend_business_checks x where x.id=c.id and x.kind='seen' and x.status<>'pending') then
    raise exception 'seen check is not ready for a claim' using errcode='PT409';end if;
  if c.kind='business' and exists(select 1 from private.frontend_business_checks x where x.id=c.id and x.kind='seen'
    and x.assigned_to is not null and x.assigned_to<>actor and x.visit_report is null) then
    perform internal.staff_actor('decision:approve');end if;
  if c.kind='business' and exists(select 1 from private.frontend_cipc_reviews d join private.frontend_business_checks x on x.id=d.check_id
    where d.check_id=c.id and (d.submitted_at is null or x.status<>'pending')) then
    raise exception 'CIPC case is not ready for a claim' using errcode='PT409';end if;
  if c.subject_id = actor then raise exception 'self-review is not allowed' using errcode = '42501'; end if;
  if c.claimed_by is not null and c.claimed_by <> actor and c.claim_expires_at > clock_timestamp() then
    raise exception 'case claimed by another reviewer' using errcode = 'PT409';
  end if;
  update private.evidence_cases set claimed_by = actor, claim_expires_at = clock_timestamp() + interval '30 minutes',
    claim_generation=claim_generation+1,claim_nonce=pg_catalog.gen_random_uuid()
  where id = c.id and claim_generation<9223372036854775807 returning * into c;
  if not found then raise exception 'claim generation exhausted' using errcode='PT409'; end if;
  return jsonb_build_object('case_id', c.id, 'version', c.version,'claim_generation',c.claim_generation::text,
    'claim_nonce',c.claim_nonce,'claim_expires_at', c.claim_expires_at);
end;
$function$;
alter function internal.claim_evidence_case(uuid) owner to postgres;
revoke all on function internal.claim_evidence_case(uuid) from public, anon, authenticated, service_role;
grant execute on function internal.claim_evidence_case(uuid) to authenticated;

CREATE OR REPLACE FUNCTION internal.propose_decision(p_case_id uuid, p_expected_version integer, p_action text, p_payload jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.staff_actor('decision:propose'); c private.evidence_cases; d private.decisions; subject uuid;
begin
  if p_expected_version is null or p_expected_version not between 1 and 2147483646 then
    raise exception 'positive expected case version required' using errcode='22023';
  end if;
  select e.subject_id into subject from private.evidence_cases e where e.id=p_case_id;
  if not found then raise exception 'case not open' using errcode='22023'; end if;
  perform internal.lock_evidence_subject(subject);
  select * into c from private.evidence_cases e where e.id = p_case_id for update;
  if not found or c.status <> 'open' then raise exception 'case not open' using errcode = '22023'; end if;
  actor:=internal.staff_actor('decision:propose');
  if c.kind='posting_route' then
    raise exception 'a shop visit has its own steps' using errcode='PT409',detail='posting_route_case'; end if;
  if c.subject_id = actor then raise exception 'self-review is not allowed' using errcode = '42501'; end if;
  if c.version <> p_expected_version then raise exception 'case changed since review' using errcode = 'PT409'; end if;
  -- 20261125174942: an account is never restricted while it holds an active
  -- admin role; that role ends first, with another admin's approval.
  if p_action = 'restrict_account' and exists(select 1 from private.staff_roles s
      where s.user_id = c.subject_id and s.role = 'admin' and s.revoked_at is null) then
    raise exception 'End this person''s admin role first' using errcode = 'PT409', detail = 'subject_is_admin';
  end if;
  insert into private.decisions (case_id, action, payload, case_version, reviewed_snapshot, proposed_by)
  values (c.id, p_action, coalesce(p_payload, '{}'), c.version, internal.evidence_case_snapshot(c.id), actor) returning * into d;
  return jsonb_build_object('decision_id', d.id, 'case_version', d.case_version);
end;
$function$;
alter function internal.propose_decision(uuid,integer,text,jsonb) owner to postgres;
revoke all on function internal.propose_decision(uuid,integer,text,jsonb) from public, anon, authenticated, service_role;
grant execute on function internal.propose_decision(uuid,integer,text,jsonb) to authenticated;

CREATE OR REPLACE FUNCTION internal.approve_decision(p_decision_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid := internal.staff_actor('decision:approve'); d private.decisions; c private.evidence_cases; case_id uuid; subject uuid;
begin
  select x.case_id,e.subject_id into case_id,subject from private.decisions x join private.evidence_cases e on e.id=x.case_id where x.id=p_decision_id;
  if not found then raise exception 'decision not open' using errcode='22023'; end if;
  perform internal.lock_evidence_subject(subject);
  select * into c from private.evidence_cases e where e.id=case_id for update;
  select * into d from private.decisions x where x.id = p_decision_id for update;
  if not found or d.status <> 'proposed' then raise exception 'decision not open' using errcode = '22023'; end if;
  actor:=internal.staff_actor('decision:approve');
  if c.kind='posting_route' then
    raise exception 'a shop visit has its own steps' using errcode='PT409',detail='posting_route_case'; end if;
  if actor in (d.proposed_by, c.subject_id) then
    raise exception 'a second, independent approver is required' using errcode = '42501';
  end if;
  if c.version is distinct from d.case_version or c.status <> 'open'
    or internal.evidence_case_snapshot(c.id) is distinct from d.reviewed_snapshot then
    raise exception 'case changed after proposal' using errcode = 'PT409';
  end if;
  -- 20261125174942: checked again at approval, in case the person became an
  -- admin after the proposal.
  if d.action = 'restrict_account' and exists(select 1 from private.staff_roles s
      where s.user_id = c.subject_id and s.role = 'admin' and s.revoked_at is null) then
    raise exception 'End this person''s admin role first' using errcode = 'PT409', detail = 'subject_is_admin';
  end if;
  if d.action = 'restrict_account' and d.payload ? 'identity_fact_id' then
    lock table private.staff_roles in share mode;
    if exists(select 1 from private.accepted_identity_facts f
        join private.accepted_identity_facts o on o.identity_hmac = f.identity_hmac
        join private.staff_roles s on s.user_id = o.owner_id and s.role = 'admin' and s.revoked_at is null
        where f.id::text = d.payload->>'identity_fact_id') then
      raise exception 'End this person''s admin role first' using errcode = 'PT409', detail = 'subject_is_admin';
    end if;
  end if;
  update private.decisions set status = 'approved', approved_by = actor, approved_at = statement_timestamp()
  where id = d.id;
  update private.evidence_cases set status = 'decided', version = version + 1, claimed_by = null, claim_expires_at = null,claim_nonce=null
  where id = c.id;
  return jsonb_build_object('decision_id', d.id, 'status', 'approved');
end;
$function$;
alter function internal.approve_decision(uuid) owner to postgres;
revoke all on function internal.approve_decision(uuid) from public, anon, authenticated, service_role;
grant execute on function internal.approve_decision(uuid) to authenticated;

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
  perform internal.end_posting_route_case(v.id, 'cancelled', 'account_closed', null)
    from private.posting_route_cases v where v.owner_id = p_user_id and v.ended_at is null;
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

CREATE OR REPLACE FUNCTION internal.erase_closed_account(p_user uuid, p_by text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare er private.account_erasures; reason text; earlier_retention text; counts jsonb := '{}'::jsonb; n integer;
begin
  if p_user is null or p_by is null or p_by not in ('staff', 'sweep') then
    raise exception 'account and erasing party required' using errcode = '22023';
  end if;
  perform internal.lock_evidence_subject(p_user);
  select * into er from private.account_erasures e where e.user_id = p_user for update;
  if not found then raise exception 'account is not closed' using errcode = 'PT404', detail = 'account_not_closed'; end if;
  if er.erased_at is not null or er.erase_after > statement_timestamp() then
    return internal.account_erasure_state(p_user);
  end if;
  reason := internal.account_erasure_hold(p_user);
  if reason is not null then
    update private.account_erasures set blocked_at = statement_timestamp(), blocked_reason = reason
      where user_id = p_user;
    return internal.account_erasure_state(p_user);
  end if;
  earlier_retention := coalesce(pg_catalog.current_setting('vm.retention', true), '');
  perform pg_catalog.set_config('vm.retention', 'on', true);
  perform pg_catalog.set_config('vm.erasure', p_user::text, true);

  select count(*) into n from private.enquiries q where q.owner_id = p_user or q.sender_account_id = p_user;
  counts := counts || jsonb_build_object('enquiries', n);
  -- Enquiries the account sent, with the other owner's notice and email.
  with gone as (
    delete from private.enquiries q where q.sender_account_id = p_user returning q.id
  ), notices as (
    delete from private.notifications x using gone where x.kind = 'enquiry_received' and x.subject_id = gone.id
  )
  delete from private.outbox_events o using gone where o.kind = 'enquiry_received' and o.subject_id = gone.id;
  -- Sponsored places first: deleting a place returns its grant.
  delete from private.organisation_sponsorships s where s.owner_id = p_user;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('sponsored_places', n);
  -- Posts, with their edit copies, contacts, media links, search documents,
  -- received enquiries and everything else that belongs to a post.
  delete from private.posts p where p.owner_id = p_user;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('posts', n);
  delete from private.event_submissions e where e.owner_id = p_user;
  delete from private.enquiries q where q.owner_id = p_user;
  delete from private.notifications x where x.account_id = p_user;
  delete from private.outbox_events o where o.owner_id = p_user;
  delete from private.profiles x where x.account_id = p_user;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('profile', n);
  -- Likes made signed in (20261119172135_post_views_and_likes.sql).
  delete from private.post_likes l where l.account_id = p_user;
  delete from private.frontend_form_drafts d where d.owner_id = p_user;
  delete from private.listing_price_drafts d where d.owner_id = p_user;
  delete from private.intro_trial_requests t where t.owner_id = p_user;
  delete from private.frontend_business_checks b where b.owner_id = p_user;
  -- A shop visit: its details go now; who did what stays as long as its rule says.
  perform internal.end_posting_route_case(v.id, 'cancelled', 'account_erased', null)
    from private.posting_route_cases v where v.owner_id = p_user and v.ended_at is null;
  perform internal.clear_posting_route_case(v.id) from private.posting_route_cases v where v.owner_id = p_user;
  delete from private.organisation_admins a where a.account_id = p_user;
  delete from private.organisation_applications a where a.applicant_id = p_user;
  -- 20261203200027: the member's organisation links (their sponsored places
  -- go with them) and institution registrations. A registration's letter
  -- case closes; the letter file and the case follow the verification
  -- retention.
  delete from private.organisation_affiliations f where f.account_id = p_user;
  update private.evidence_cases c set status = 'closed', claimed_by = null, claim_expires_at = null,
      claim_nonce = null, version = least(c.version::bigint+1,2147483647)::integer
    where c.subject_id = p_user and c.kind = 'registration' and c.status = 'open';
  delete from private.organisation_registrations r where r.applicant_id = p_user;
  delete from private.entitlement_members m where m.member_id = p_user or m.added_by = p_user
    or m.entitlement_id in (select e.id from private.entitlements e where e.owner_id = p_user);
  delete from private.frontend_post_commands c where c.owner_id = p_user;
  delete from private.frontend_post_action_receipts r where r.owner_id = p_user;
  delete from private.account_acquisitions a where a.account_id = p_user;
  delete from private.communication_choice_events c where c.account_id = p_user;
  -- 20261205214500: the member's social media sharing choices.
  delete from private.post_social_share_events s where s.account_id = p_user;
  delete from private.signup_terms_acceptances a where a.account_id = p_user;
  delete from private.posting_terms_acceptances a where a.owner_id = p_user;
  -- Member invitations (20261120040242_signup_mode_member_invitations.sql):
  -- the one the account used and any for its address, with their history.
  delete from private.member_invitation_events e where e.email in (
    select m.email from private.member_invitations m where m.claimed_by = p_user
    union select lower(u.email) from auth.users u where u.id = p_user and u.email is not null);
  delete from private.member_invitations m where m.claimed_by = p_user
    or m.email = (select lower(u.email) from auth.users u where u.id = p_user);
  delete from private.verification_localities l where l.owner_id = p_user;
  -- Photos and videos nothing kept still uses: queued for deletion from
  -- storage now (the media cleanup job deletes the objects).
  update private.media_objects m set state = 'cleanup_required', cleanup_lease_until = null
    where m.owner_id = p_user and m.state in ('intent', 'ready', 'rejected') and not internal.media_object_in_use(m.id);
  get diagnostics n = row_count; counts := counts || jsonb_build_object('media_queued', n);

  -- Paid time ends; payment records stay for their tax years, no longer
  -- linked to the account.
  update private.entitlements e set status = 'revoked', revoked_reason = 'account_erased'
    where e.owner_id = p_user and e.status <> 'revoked';
  update private.trial_identities t set owner_id = null, entitlement_id = null,
      detached_at = er.closed_at, retain_until = er.closed_at + interval '3 years'
    where t.owner_id = p_user;
  update private.post_activations a set owner_id = null where a.owner_id = p_user;
  update private.entitlements e set owner_id = null where e.owner_id = p_user;
  update private.payments p set owner_id = null where p.owner_id = p_user;
  get diagnostics n = row_count; counts := counts || jsonb_build_object('payments_unlinked', n);
  update private.customer_invoices i set account_id = null where i.account_id = p_user;
  update private.invoice_transfers t set account_id = null where t.account_id = p_user;
  update private.payment_refund_requests r set account_id = null where r.account_id = p_user;
  update private.partner_commissions c set referred_account_id = null where c.referred_account_id = p_user;
  update private.individual_slot_limits l set account_id = null where l.account_id = p_user;
  update private.slot_packages k set owner_id = null where k.owner_id = p_user;
  -- Package invoice requests (20261119025106): an open one is withdrawn (it
  -- leaves the staff queue), then every one is kept unlinked like its invoice.
  update private.package_invoice_requests r set status = 'withdrawn', closed_at = statement_timestamp()
    where r.account_id = p_user and r.status in ('requested', 'awaiting_approval');
  update private.package_invoice_requests r set account_id = null where r.account_id = p_user;

  perform internal.remove_account_sign_in(p_user);
  perform pg_catalog.set_config('vm.erasure', '', true);
  perform pg_catalog.set_config('vm.retention', earlier_retention, true);
  update private.account_erasures set erased_at = statement_timestamp(), erased_by = p_by, erased_counts = counts,
      blocked_at = null, blocked_reason = null, auth_checked_at = statement_timestamp()
    where user_id = p_user;
  -- Deleting the Auth user never undoes the finished erasure: a failure is
  -- recorded and the daily check tries again.
  begin
    if internal.remove_erased_auth_user(p_user) then
      update private.account_erasures set auth_removed_at = statement_timestamp() where user_id = p_user;
    end if;
  exception when others then
    update private.account_erasures set blocked_at = statement_timestamp(), blocked_reason = 'error',
        blocked_detail = sqlstate
      where user_id = p_user;
  end;
  return internal.account_erasure_state(p_user);
end;
$function$;
alter function internal.erase_closed_account(uuid,text) owner to postgres;
revoke all on function internal.erase_closed_account(uuid,text) from public, anon, authenticated, service_role;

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
  -- A shop visit in progress ends. An ID that both sides typed the same counts
  -- as confirmed; one that only one side typed blocks nobody.
  perform internal.end_posting_route_case(c.id,'refused','not_allowed',null)
    from private.posting_route_cases c where c.owner_id=new.account_id and c.ended_at is null;
  if not exists(select 1 from private.posting_route_permissions r where r.owner_id=new.account_id)
    and not exists(select 1 from private.posting_route_cases c where c.owner_id=new.account_id and c.identity_hmac is not null) then return null; end if;
  -- Every fingerprint first, in one order, with those the ban of an accepted ID
  -- locks after this; then the numbers, so that nobody proves one meanwhile.
  for v in select distinct x.value from (select i.identity_hmac as value from private.posting_route_identities i where i.owner_id=new.account_id
      union all select c.identity_hmac from private.posting_route_cases c where c.owner_id=new.account_id and c.identity_hmac is not null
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
    union select 'identity',c.identity_hmac from private.posting_route_cases c where c.owner_id=new.account_id and c.identity_hmac is not null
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

CREATE OR REPLACE FUNCTION internal.unavailable_viewing_hours(subject uuid, verifier uuid, skip_case uuid, video boolean)
 RETURNS timestamp with time zone[]
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  with capacity as (
    select count(distinct r.user_id) n,(select count(*) from private.viewing_lines) lines from private.staff_roles r
    join private.current_account_access a on a.id=r.user_id
    join private.staff_capabilities c on c.role=r.role and c.capability='case:claim'
    join private.staff_capabilities v on v.role=r.role and v.capability='evidence:view'
    where r.revoked_at is null and r.user_id<>subject
  ), occupied as (
    select b.id,b.owner_id,t.at_time,t.staff,b.seen_method from private.frontend_business_checks b
    cross join lateral (values
      (coalesce(b.scheduled_for,case when b.available_slots[1] ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:00:00[.]000Z$'
        and pg_input_is_valid(b.available_slots[1],'timestamptz') then b.available_slots[1]::timestamptz end),b.assigned_to),
      (b.proposed_for,b.proposed_by)) t(at_time,staff)
    where b.kind='seen' and b.status in('pending','info_requested') and b.id is distinct from skip_case
    union all select c.id,c.owner_id,c.visit_at,c.visitor_id,'visit' from private.posting_route_cases c
      where c.ended_at is null and c.visit_at is not null and c.id is distinct from skip_case
  ), hours as (
    select h from generate_series(date_trunc('hour',statement_timestamp())+interval '1 hour',
      statement_timestamp()+interval '30 days',interval '1 hour') h
    where extract(hour from h at time zone 'Africa/Johannesburg') between 10 and 16
  )
  select array(select h from hours cross join capacity left join occupied o
      on o.at_time>h-interval '1 hour' and o.at_time<h+interval '1 hour'
    group by h,n,lines having count(distinct o.id)>=n
      or (video and count(distinct o.id) filter(where o.seen_method='video')>=lines) or bool_or(o.owner_id=subject or o.staff=verifier)
    order by h);
$function$;
alter function internal.unavailable_viewing_hours(uuid,uuid,uuid,boolean) owner to postgres;
revoke all on function internal.unavailable_viewing_hours(uuid,uuid,uuid,boolean) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.claim_evidence_cleanup(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare rows jsonb:='[]'::jsonb; candidate record; art private.evidence_artifacts; token uuid;
begin
  if p_limit is null or p_limit not between 1 and 100 then raise exception 'limit 1 to 100' using errcode='22023'; end if;
  for candidate in select a.id,a.owner_id,a.case_id from private.evidence_artifacts a
    where ((a.state='intent' and a.created_at<statement_timestamp()-interval '1 hour')
      or (a.state in('uploaded','clean','rejected') and coalesce(a.retain_until,a.created_at+interval '90 days')<=statement_timestamp()
        and not exists(select 1 from private.verification_identity_submissions s
          where s.selfie_artifact_id=a.id and internal.identity_record_kept(s.id)))
      or (a.state='cleanup_required' and coalesce(a.cleanup_lease_until,'-infinity'::timestamptz)<=statement_timestamp()))
      -- Filter holds before the batch limit, and check them again under locks.
      -- Otherwise a held prefix can starve every later unheld artifact forever.
      and not exists(select 1 from private.legal_holds h where h.subject_id=a.owner_id and h.released_at is null)
      and not internal.evidence_fraud_held(a.case_id)
      -- A photo of a shop visit also stays while a report about the account is open.
      and not (a.purpose='route_visit_photo' and internal.posting_route_kept(a.owner_id))
    order by a.owner_id,a.case_id,a.id limit p_limit
  loop
    if not pg_catalog.pg_try_advisory_xact_lock(pg_catalog.hashtextextended(candidate.owner_id::text,2408)) then continue; end if;
    perform c.id from private.evidence_cases c where c.id=candidate.case_id for update skip locked;
    if not found then continue; end if;
    select a.* into art from private.evidence_artifacts a where a.id=candidate.id for update skip locked;
    if not found then continue; end if;
    if exists(select 1 from private.legal_holds h where h.subject_id=art.owner_id and h.released_at is null)
      or internal.evidence_fraud_held(art.case_id)
      or (art.purpose='route_visit_photo' and internal.posting_route_kept(art.owner_id)) then continue; end if;
    if not ((art.state='intent' and art.created_at<statement_timestamp()-interval '1 hour')
      or (art.state in('uploaded','clean','rejected') and coalesce(art.retain_until,art.created_at+interval '90 days')<=statement_timestamp()
        and not exists(select 1 from private.verification_identity_submissions s
          where s.selfie_artifact_id=art.id and internal.identity_record_kept(s.id)))
      or (art.state='cleanup_required' and coalesce(art.cleanup_lease_until,'-infinity'::timestamptz)<=statement_timestamp())) then continue; end if;
    token:=pg_catalog.gen_random_uuid();
    update private.evidence_artifacts set state='cleanup_required',cleanup_token=token,cleanup_lease_until=statement_timestamp()+interval '5 minutes' where id=art.id;
    rows:=rows||jsonb_build_array(jsonb_build_object('artifact_id',art.id,'object_key',art.object_key,'claim_token',token,'lease_until',statement_timestamp()+interval '5 minutes'));
  end loop;
  return rows;
end;
$function$;
alter function internal.claim_evidence_cleanup(integer) owner to postgres;
revoke all on function internal.claim_evidence_cleanup(integer) from public, anon, authenticated, service_role;
grant execute on function internal.claim_evidence_cleanup(integer) to service_role;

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
    ('shop_visits',$q$select c.state,c.visit_at,c.details,c.consent_version,c.consent_at,c.confirmed_name,c.invited_at,c.ended_at,
      (select count(*) from private.posting_route_case_photos p where p.case_id=c.id) photos
      from private.posting_route_cases c where c.owner_id=$1 order by c.invited_at,c.id$q$),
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
      and internal.end_posting_route(p_owner,'The approval ran out.') then done:=1; end if;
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

CREATE OR REPLACE FUNCTION internal.retention_posting_routes(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare v record; due jsonb:='[]'::jsonb; n integer; failed integer:=0;
  waited text:=current_setting('lock_timeout'); counts jsonb:='{"visit_ran_out":0,"visit_places":0,"visit_details":0,"visit_history":0,"ran_out":0,"details":0,"history":0,"checks":0,"blocks":0,"proposals":0}'::jsonb;
begin
  -- visit_ran_out: a shop visit not finished in time. visit_places, visit_details:
  -- where photos were taken, and what was noted, 30 days after the end (places of
  -- an approval 90 days). visit_history: 12 months, or with its approval.
  -- Codes and typed entries that ran out go at every run.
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
    union all (select 'visit_ran_out',c.owner_id,c.id from private.posting_route_cases c
      where c.ended_at is null and c.expires_at<=statement_timestamp() order by random() limit p_limit)
    union all (select 'visit_places',c.owner_id,c.id from private.posting_route_cases c
      where c.ended_at<=statement_timestamp()-case c.state when 'approved' then interval '90 days' else interval '30 days' end
        and exists(select 1 from private.posting_route_case_photos p where p.case_id=c.id and (p.latitude is not null or p.longitude is not null))
        and not internal.posting_route_kept(c.owner_id) order by random() limit p_limit)
    union all (select 'visit_details',c.owner_id,c.id from private.posting_route_cases c
      where c.ended_at<=statement_timestamp()-interval '30 days' and c.state<>'approved' and c.cleared_at is null
        and not internal.posting_route_kept(c.owner_id) order by random() limit p_limit)
    union all (select 'visit_history',c.owner_id,c.id from private.posting_route_cases c
      where c.ended_at<=statement_timestamp()-interval '12 months' and c.cleared_at is not null and c.permission_id is null
        and not internal.posting_route_kept(c.owner_id) order by random() limit p_limit)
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
      where not exists(select 1 from private.posting_route_permissions r where r.owner_id=c.owner_id)
        and not exists(select 1 from private.posting_route_cases o where o.owner_id=c.owner_id and o.ended_at is null) and not internal.posting_route_kept(c.owner_id)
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
  begin
    -- What was typed goes with its code. A code in use is left for the next run.
    delete from private.posting_route_case_codes c where c.id in(select k.id from private.posting_route_case_codes k
      where k.expires_at<=statement_timestamp() order by k.expires_at limit p_limit for update skip locked);
  exception when others then
    failed:=failed+1; raise warning 'posting route codes not cleaned: %',sqlstate;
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
    e.actor_id,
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
    e.actor_id,
    e.owner_id AS target_id,
    'account'::text AS target_type,
    (('posting_route:'::text || e.kind) || '_'::text) || e.event AS action,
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
  WHERE b.released_at IS NOT NULL
UNION ALL
 SELECT 'route_visit:'::text || e.id::text AS id,
    e.created_at AS occurred_at,
    e.actor_id AS actor_id,
    c.owner_id AS target_id,
    'account'::text AS target_type,
    'posting_route:visit_'::text || e.event AS action,
    NULL::text AS reason
   FROM private.posting_route_case_events e
     JOIN private.posting_route_cases c ON c.id = e.case_id
  WHERE e.actor_id IS NOT NULL AND e.actor_id <> c.owner_id;
alter view private.frontend_staff_nonpayment_audit_events owner to postgres;
revoke all on private.frontend_staff_nonpayment_audit_events from public, anon, authenticated, service_role;

create or replace trigger posting_route_artifact_guard before insert or update of purpose, case_id on private.evidence_artifacts
  for each row execute function internal.posting_route_artifact_guard();
create or replace trigger posting_route_case_events_append_only before update or delete on private.posting_route_case_events
  for each row execute function internal.append_only_guard();
create or replace trigger posting_route_case_events_no_truncate before truncate on private.posting_route_case_events
  for each statement execute function internal.append_only_guard();

commit;
