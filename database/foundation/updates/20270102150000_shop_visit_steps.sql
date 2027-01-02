-- Shop visits, from the invitation to the report (2 January 2027). Both routes
-- stay off and no other setting can be stored. 24 new internal functions, none with
-- a grant: no member, staff member or server can call one until a later update
-- gives it a door, so nothing changes for anybody.
--
-- The steps: invite, write down the shop, book and agree, choose the visitor,
-- show and scan a code, both type the ID number (only its fingerprint arrives
-- here), photos, and the report or a refusal. The owner can stop, and an
-- administrator can end a visit, whatever the route is set to. Who invites or
-- chooses never visits, and the reverse.
--
-- ORDER: after 20270102120000_shop_visit_cases.sql; apply first, then merge.
-- The live website works with it unchanged.
-- It refuses with 55000 unless every function listed that it calls has its
-- reviewed body, owner, security mode, volatility, search path and grants, and
-- the tables and the staff history view are as reviewed, or all of this update
-- is present, unchanged. The first run also refuses when an approval exists or a
-- route is open. So it may be run again, but never over a later change.
-- Read-only preflight: ../preflight/20270102150000_shop_visit_steps.check.sql.
-- Rollback: ../rollback/20270102150000_shop_visit_steps.down.sql.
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
      ('internal.posting_route_text(text,integer,integer)'),
      ('internal.lock_posting_route_case(uuid,integer)'),
      ('internal.assert_posting_route_visit_open(boolean)'),
      ('internal.posting_route_took_part(uuid,uuid,text)'),
      ('internal.posting_route_address_key(text)'),
      ('internal.posting_route_own_identity(uuid,text)'),
      ('internal.join_posting_route_case(uuid,uuid,uuid,text)'),
      ('internal.posting_route_visitors(uuid,uuid,timestamp with time zone)'),
      ('internal.posting_route_hour_fits(uuid[],uuid[],timestamp with time zone)'),
      ('internal.void_posting_route_visit(uuid)'),
      ('internal.invite_posting_route_visit(uuid)'),
      ('internal.save_posting_route_visit_details(uuid,integer,text,text,text)'),
      ('internal.book_posting_route_visit(uuid,integer,timestamp with time zone,text)'),
      ('internal.choose_posting_route_visitor(uuid,integer,uuid)'),
      ('internal.show_posting_route_code(uuid,integer,uuid,text)'),
      ('internal.use_posting_route_code(uuid,integer,text)'),
      ('internal.record_posting_route_id_entry(uuid,integer,uuid,uuid,uuid,text)'),
      ('internal.posting_route_visit_in_hand(uuid)'),
      ('internal.reserve_posting_route_photo(uuid,text,text,boolean,numeric,numeric)'),
      ('internal.remove_posting_route_photo(uuid,uuid)'),
      ('internal.report_posting_route_visit(uuid,integer,jsonb)'),
      ('internal.refuse_posting_route_visit(uuid,text)'),
      ('internal.cancel_posting_route_visit(uuid)'),
      ('internal.end_posting_route_visit(uuid,text)')
    ) v(signature) where to_regprocedure(v.signature) is not null loop
    if (select p.proisstrict from pg_proc p where p.oid=fn.signature) then
      raise exception 'shop visit steps precondition: the settings or grants of % were changed',fn.signature using errcode='55000';
    end if;
    execute format('alter function %s called on null input',fn.signature);
  end loop;
  for fn in select * from (values
      ('internal.staff_actor(text)','269f0871f156f57c029cedcab72f6c3f','269f0871f156f57c029cedcab72f6c3f',true,'','vv'),
      ('internal.price_draft_actor()','2c1b68ea7020dd0f70b7a3b069e6682d','2c1b68ea7020dd0f70b7a3b069e6682d',true,'','vv'),
      ('internal.lock_evidence_subject(uuid)','3ef77cf81542607c0ba91f6687255f01','3ef77cf81542607c0ba91f6687255f01',false,'','vv'),
      ('internal.privacy_text(text,integer,integer)','50c53405245bc94a2740aca83de954f6','50c53405245bc94a2740aca83de954f6',false,'','ii'),
      ('internal.assert_posting_route_staff(uuid,uuid,text)','13f4c6f1584db8630bf9342f38746aaf','13f4c6f1584db8630bf9342f38746aaf',false,'','vv'),
      ('internal.posting_route_related(uuid,uuid)','d5cb811b5568d9abff6b0bad94e3ec43','d5cb811b5568d9abff6b0bad94e3ec43',false,'','ss'),
      ('internal.current_verified_identity(uuid)','21ddcbe302db51a56431583aedae6957','21ddcbe302db51a56431583aedae6957',false,'','vv'),
      ('internal.record_posting_route_id_holds(uuid)','597a6906331128f9301c434eaf9c4463','597a6906331128f9301c434eaf9c4463',false,'','vv'),
      ('internal.phone_number_banned(text)','8044572614b6fce6a0a8d0d9b699f102','8044572614b6fce6a0a8d0d9b699f102',false,'','ss'),
      ('internal.validate_seen_hour(timestamp with time zone)','61c3718e6946b645cacb518637a0f101','61c3718e6946b645cacb518637a0f101',false,'','vv'),
      ('internal.unavailable_viewing_hours(uuid,uuid,uuid,boolean)','12f2f09ad8f1600f97d81ff4f5851a62','12f2f09ad8f1600f97d81ff4f5851a62',false,'','ss'),
      ('internal.end_posting_route_case(uuid,text,text,uuid)','8bcee1063dc20bc7779e2d7cfd12d0dd','8bcee1063dc20bc7779e2d7cfd12d0dd',false,'','vv'),
      ('internal.posting_route_text(text,integer,integer)',null::text,'26f65aff8c50dc6fb226d4339690b85a',false,'','vv'),
      ('internal.lock_posting_route_case(uuid,integer)',null::text,'20cf6e66d50860b663667b066982f5ee',false,'','vv'),
      ('internal.assert_posting_route_visit_open(boolean)',null::text,'69c38746871038ce775f4ac417bfb8a1',false,'','vv'),
      ('internal.posting_route_took_part(uuid,uuid,text)',null::text,'621a6bb5be2dfd67f44b6de43c89cb98',false,'','vv'),
      ('internal.posting_route_address_key(text)',null::text,'eb4f699b2ad561dbf29a63d95ac5b45f',false,'','vv'),
      ('internal.posting_route_own_identity(uuid,text)',null::text,'d6e738f10e7820560174861a3adde407',false,'','vv'),
      ('internal.join_posting_route_case(uuid,uuid,uuid,text)',null::text,'bf45435eb6fdb195cc11313b2fd7ef16',false,'','vv'),
      ('internal.posting_route_visitors(uuid,uuid,timestamp with time zone)',null::text,'7a6ff538df34012433bc435851d7a7bc',false,'','vv'),
      ('internal.posting_route_hour_fits(uuid[],uuid[],timestamp with time zone)',null::text,'7f04c9ec680423198e0a1abcb11a5cd5',false,'','vv'),
      ('internal.void_posting_route_visit(uuid)',null::text,'6962f830f155d48ac445e5b1b1e78a63',false,'','vv'),
      ('internal.invite_posting_route_visit(uuid)',null::text,'ab89c8598a080f0489d467373f7f523f',false,'','vv'),
      ('internal.save_posting_route_visit_details(uuid,integer,text,text,text)',null::text,'86595661fc985d7f194341e4e408543f',false,'','vv'),
      ('internal.book_posting_route_visit(uuid,integer,timestamp with time zone,text)',null::text,'786f7fd277d34c0759131f83c03daa5d',false,'','vv'),
      ('internal.choose_posting_route_visitor(uuid,integer,uuid)',null::text,'2314fc380cfcff1ad2f42150c9dfd57c',false,'','vv'),
      ('internal.show_posting_route_code(uuid,integer,uuid,text)',null::text,'90f746a78eebd3edeffc4a6a478fced6',false,'','vv'),
      ('internal.use_posting_route_code(uuid,integer,text)',null::text,'0c1da514c6643c0a6c0d23dd17b6adf6',false,'','vv'),
      ('internal.record_posting_route_id_entry(uuid,integer,uuid,uuid,uuid,text)',null::text,'fa19ab63f5dcdfb47243b7ba4af9c8ac',false,'','vv'),
      ('internal.posting_route_visit_in_hand(uuid)',null::text,'8ed7f8c2762eb8e85d5ed27dfee67fc6',false,'','vv'),
      ('internal.reserve_posting_route_photo(uuid,text,text,boolean,numeric,numeric)',null::text,'80fe3c15b72306d9a61ff18795340ed9',false,'','vv'),
      ('internal.remove_posting_route_photo(uuid,uuid)',null::text,'f15f6957fbf84c3aa745ad5cca4b7a6f',false,'','vv'),
      ('internal.report_posting_route_visit(uuid,integer,jsonb)',null::text,'be2ae91690573bed758c12042265f2df',false,'','vv'),
      ('internal.refuse_posting_route_visit(uuid,text)',null::text,'26460f4d1374272bd576eabaa40e0d14',false,'','vv'),
      ('internal.cancel_posting_route_visit(uuid)',null::text,'f80951136c8126791539f44ef16f3405',false,'','vv'),
      ('internal.end_posting_route_visit(uuid,text)',null::text,'8e7b55fa64fc5aca203170e344f91bc1',false,'','vv')
    ) v(signature,reviewed,applied,definer,member,volatility) loop
    select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p where p.oid=to_regprocedure(fn.signature);
    waiting:=waiting and body is not distinct from fn.reviewed;
    done:=done and body is not distinct from fn.applied;
    if body is distinct from fn.reviewed and body is distinct from fn.applied then
      raise exception 'shop visit steps precondition: % is not the reviewed body (%)',fn.signature,coalesce(body,'missing') using errcode='55000';
    end if;
    -- "create or replace" and the grants below would put these back silently.
    if body is not null and (not exists(select 1 from pg_proc p where p.oid=to_regprocedure(fn.signature)
        and pg_get_userbyid(p.proowner)='postgres' and p.prosecdef=fn.definer and not p.proisstrict
        and p.provolatile=substr(fn.volatility,case when md5(replace(p.prosrc,E'\r\n',E'\n'))=fn.applied then 2 else 1 end,1)::"char"
        and p.proconfig=array['search_path=pg_catalog'])
      or exists(select 1 from (values('anon'),('authenticated'),('service_role')) r(role)
        where has_function_privilege(r.role,to_regprocedure(fn.signature),'execute') <> (fn.member=r.role)
          or has_function_privilege(r.role,to_regprocedure(fn.signature),'execute with grant option'))) then
      raise exception 'shop visit steps precondition: the settings or grants of % were changed',fn.signature using errcode='55000';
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
    if tables is distinct from '6e63036ddc872356b29cfcebe9b44e54' then
      raise exception 'shop visit steps precondition: a table or the view is not as reviewed (%)',tables using errcode='55000'; end if;
    if exists(select 1 from private.posting_route_permissions) or exists(select 1 from private.posting_route_settings s where s.mode<>'off') then
      raise exception 'shop visit steps precondition: an approval exists or a route is open' using errcode='55000'; end if;
  elsif not done or tables is distinct from '6e63036ddc872356b29cfcebe9b44e54' then
    raise exception 'shop visit steps precondition: only part of this update is present, or it was changed (%)',coalesce(tables,'missing') using errcode='55000';
  end if;
end$$;

-- A short text of a shop visit: no control characters and nothing that could be
-- an ID number (13 digits, also with spaces or dashes between them).
CREATE OR REPLACE FUNCTION internal.posting_route_text(p_value text, p_min integer, p_max integer)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare clean text:=internal.privacy_text(p_value,p_min,p_max);
begin
  if clean ~ '[[:cntrl:]]' then raise exception 'check the text' using errcode='22023'; end if;
  if clean ~ '([0-9][^0-9[:alpha:]]*){13}' then
    raise exception 'an ID number may not be written here' using errcode='22023',detail='posting_route_id_number'; end if;
  return clean;
end;
$function$;
alter function internal.posting_route_text(text,integer,integer) owner to postgres;
revoke all on function internal.posting_route_text(text,integer,integer) from public, anon, authenticated, service_role;

-- One visit, locked after its account, for whoever acts on it.
CREATE OR REPLACE FUNCTION internal.lock_posting_route_case(p_case uuid, p_version integer)
 RETURNS private.posting_route_cases
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare x private.posting_route_cases; owner uuid;
begin
  select c.owner_id into owner from private.posting_route_cases c where c.id=p_case;
  if owner is null then raise exception 'shop visit not found' using errcode='PT404'; end if;
  perform internal.lock_evidence_subject(owner);
  select * into x from private.posting_route_cases c where c.id=p_case for update;
  if not found then raise exception 'shop visit not found' using errcode='PT404'; end if;
  if x.ended_at is not null or x.expires_at<=clock_timestamp() or (p_version is not null and x.version<>p_version) then
    raise exception 'this shop visit changed' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  return x;
end;
$function$;
alter function internal.lock_posting_route_case(uuid,integer) owner to postgres;
revoke all on function internal.lock_posting_route_case(uuid,integer) from public, anon, authenticated, service_role;

-- Whether the route takes this step now. New visits need "on"; a renewal also
-- goes on while the route only serves those who have it.
CREATE OR REPLACE FUNCTION internal.assert_posting_route_visit_open(p_renewal boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare m text;
begin
  select s.mode into m from private.posting_route_settings s where s.route='shop_visit' for share;
  if not coalesce(m='on' or (p_renewal and m='existing_only'),false) then
    raise exception 'shop visits are not open' using errcode='PT409',detail='posting_route_not_ready'; end if;
end;
$function$;
alter function internal.assert_posting_route_visit_open(boolean) owner to postgres;
revoke all on function internal.assert_posting_route_visit_open(boolean) from public, anon, authenticated, service_role;

-- Whether somebody, or a person close to them, took part in the latest approval of
-- this account, or in a visit that failed since: who visited then does not visit
-- or decide now, and who decided then does not visit.
CREATE OR REPLACE FUNCTION internal.posting_route_took_part(p_owner uuid, p_staff uuid, p_side text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare latest private.posting_route_permissions;
begin
  -- The latest approval of the account counts: two visits in a row are never by
  -- the same person, and who visited never approves the next one. Somebody who
  -- visited before that may come again, so three people can go on for years.
  select r.* into latest from private.posting_route_permissions r where r.owner_id=p_owner and r.route='shop_visit' order by r.granted_at desc,r.id desc limit 1;
  return (latest.id is not null and (internal.posting_route_related(latest.gathered_by,p_staff)
      or (p_side='gathering' and internal.posting_route_related(latest.approved_by,p_staff))
      or exists(select 1 from private.posting_route_cases c join private.posting_route_case_people p on p.case_id=c.id
        -- who was chosen and replaced before the visit began did nothing
        where c.permission_id=latest.id and (p.side<>'gathering' or p.staff_id=c.visitor_id or exists(select 1 from private.posting_route_case_events e
          where e.case_id=c.id and e.event='code_used' and e.actor_id=p.staff_id))
          and (p.side='gathering' or p_side='gathering') and internal.posting_route_related(p.staff_id,p_staff))))
    -- A visit that took place since then and was refused or cancelled: that
    -- visitor does not try again, and does not approve the next one.
    or exists(select 1 from private.posting_route_cases c where c.owner_id=p_owner and c.ended_at is not null and c.state<>'approved'
      and (latest.id is null or c.ended_at>latest.granted_at)
      and exists(select 1 from private.posting_route_case_events e where e.case_id=c.id and e.event in('id_matched','reported','visitor_refused'))
      and internal.posting_route_related(c.visitor_id,p_staff));
end;
$function$;
alter function internal.posting_route_took_part(uuid,uuid,text) owner to postgres;
revoke all on function internal.posting_route_took_part(uuid,uuid,text) from public, anon, authenticated, service_role;

-- How a shop address is compared: the rule of private.posting_route_permissions.
CREATE OR REPLACE FUNCTION internal.posting_route_address_key(p_address text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  return btrim(regexp_replace(lower(regexp_replace(normalize(p_address,NFKD),'[\u0300-\u036F]','','g')),'[^a-z0-9]+',' ','g'));
end;
$function$;
alter function internal.posting_route_address_key(text) owner to postgres;
revoke all on function internal.posting_route_address_key(text) from public, anon, authenticated, service_role;

-- Whether a fingerprint is that of this staff member.
CREATE OR REPLACE FUNCTION internal.posting_route_own_identity(p_staff uuid, p_fingerprint text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  return exists(select 1 from private.accepted_identity_facts f where f.owner_id=p_staff and f.identity_hmac=p_fingerprint)
    or exists(select 1 from private.posting_route_identities i where i.owner_id=p_staff and i.identity_hmac=p_fingerprint and i.corrected_at is null);
end;
$function$;
alter function internal.posting_route_own_identity(uuid,text) owner to postgres;
revoke all on function internal.posting_route_own_identity(uuid,text) from public, anon, authenticated, service_role;

-- Staff on one side of a visit, and on that side only: a role, an own current ID
-- review, independent of the account and of everybody on the other side.
CREATE OR REPLACE FUNCTION internal.join_posting_route_case(p_case uuid, p_owner uuid, p_staff uuid, p_side text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  perform internal.assert_posting_route_staff(p_staff,p_owner,case p_side when 'oversight' then 'posting_route:configure' else 'posting_route:review' end);
  if exists(select 1 from private.posting_route_case_people p where p.case_id=p_case and p.side<>p_side
      and (p.staff_id=p_staff or internal.posting_route_related(p.staff_id,p_staff)))
    or exists(select 1 from private.posting_route_cases c where c.id=p_case and c.identity_hmac is not null
      and internal.posting_route_own_identity(p_staff,c.identity_hmac))
    or internal.posting_route_took_part(p_owner,p_staff,p_side) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  insert into private.posting_route_case_people(case_id,staff_id,side) values(p_case,p_staff,p_side) on conflict(case_id,staff_id) do nothing;
end;
$function$;
alter function internal.join_posting_route_case(uuid,uuid,uuid,text) owner to postgres;
revoke all on function internal.join_posting_route_case(uuid,uuid,uuid,text) from public, anon, authenticated, service_role;

-- Who could visit at this hour: staff with the role and an own current ID
-- review, not on the other side, and free.
CREATE OR REPLACE FUNCTION internal.posting_route_visitors(p_case uuid, p_owner uuid, p_at timestamptz)
 RETURNS setof uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  return query select r.user_id from private.staff_roles r
    join private.staff_capabilities c on c.role=r.role and c.capability='posting_route:review'
    join private.current_account_access a on a.id=r.user_id
    where r.revoked_at is null and r.user_id<>p_owner and internal.current_verified_identity(r.user_id) is not null
      and not exists(select 1 from private.posting_route_case_people p where p.case_id=p_case and p.side='oversight'
        and (p.staff_id=r.user_id or internal.posting_route_related(p.staff_id,r.user_id)))
      and not internal.posting_route_related(r.user_id,p_owner)
      and not internal.posting_route_took_part(p_owner,r.user_id,'gathering')
      -- What join_posting_route_case asks too; who has not answered yet still can.
      and coalesce((select a.independent from private.posting_route_staff_answers a
        where a.staff_id=r.user_id and a.owner_id=p_owner order by a.answered_at desc,a.id desc limit 1),true)
      and not exists(select 1 from private.account_acquisitions a join private.partners p on p.id=a.partner_id
        where a.account_id=p_owner and internal.posting_route_related(p.account_id,r.user_id))
      and not p_at=any(internal.unavailable_viewing_hours(p_owner,r.user_id,p_case,false));
end;
$function$;
alter function internal.posting_route_visitors(uuid,uuid,timestamp with time zone) owner to postgres;
revoke all on function internal.posting_route_visitors(uuid,uuid,timestamp with time zone) from public, anon, authenticated, service_role;

-- Whether every one of these visits can have a visitor of its own at that hour,
-- besides the people already used. A handful of visits and staff at most.
CREATE OR REPLACE FUNCTION internal.posting_route_hour_fits(p_cases uuid[], p_used uuid[], p_at timestamptz)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare wanted integer:=coalesce(cardinality(p_cases),0);
begin
  if wanted=0 then return true; end if;
  if wanted>8 then return false; end if;
  -- It fits exactly when every group of these visits has, together, at least as
  -- many visitors as visits. The visitors of each visit are worked out once.
  return (with can as materialized (select n.i,v.id from generate_series(1,wanted) n(i) join private.posting_route_cases c on c.id=p_cases[n.i]
        cross join lateral (select x from internal.posting_route_visitors(c.id,c.owner_id,p_at) x where not x=any(p_used)) v(id))
    select not exists(select 1 from generate_series(1,(1<<wanted)-1) g(m)
      where (select count(distinct can.id) from can where g.m&(1<<(can.i-1))<>0)<bit_count(g.m::bit(32))));
end;
$function$;
alter function internal.posting_route_hour_fits(uuid[],uuid[],timestamp with time zone) owner to postgres;
revoke all on function internal.posting_route_hour_fits(uuid[],uuid[],timestamp with time zone) from public, anon, authenticated, service_role;

-- What belongs to one booking goes when the booking, or its visitor, changes.
CREATE OR REPLACE FUNCTION internal.void_posting_route_visit(p_case uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  delete from private.posting_route_case_entries e where e.case_id=p_case;
  delete from private.posting_route_case_codes c where c.case_id=p_case;
  delete from private.posting_route_case_photos p where p.case_id=p_case;
  update private.evidence_artifacts a set retain_until=clock_timestamp() where a.case_id=p_case and a.state in('uploaded','clean','rejected');
  update private.posting_route_cases c set identity_hmac=null,confirmed_name=null,visit_word=null,report=null,reported_at=null where c.id=p_case;
end;
$function$;
alter function internal.void_posting_route_visit(uuid) owner to postgres;
revoke all on function internal.void_posting_route_visit(uuid) from public, anon, authenticated, service_role;

-- 1. An administrator invites one account.
CREATE OR REPLACE FUNCTION internal.invite_posting_route_visit(p_owner uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:configure'); visit uuid;
begin
  if p_owner is null or actor=p_owner then raise exception 'another account is required' using errcode='22023'; end if;
  perform internal.lock_evidence_subject(p_owner);
  actor:=internal.staff_actor('posting_route:configure');
  perform internal.assert_posting_route_visit_open(false);
  perform internal.assert_posting_route_staff(actor,p_owner,'posting_route:configure');
  if exists(select 1 from private.posting_route_cases c where c.owner_id=p_owner and c.ended_at is null) then
    raise exception 'a shop visit is already open' using errcode='PT409',detail='posting_route_visit_open'; end if;
  perform internal.record_posting_route_id_holds(p_owner);
  if not exists(select 1 from private.current_account_access a where a.id=p_owner)
    or exists(select 1 from private.staff_roles s where s.user_id=p_owner and s.revoked_at is null)
    or internal.current_verified_identity(p_owner) is not null
    or exists(select 1 from private.posting_route_permissions r where r.owner_id=p_owner and r.ended_at is null)
    or exists(select 1 from private.posting_route_id_holds h where h.owner_id=p_owner and h.cleared_at is null)
    or not exists(select 1 from auth.mfa_factors f where f.user_id=p_owner and f.factor_type='totp' and f.status='verified')
    or not exists(select 1 from private.verification_phone_proofs p where p.owner_id=p_owner and p.revoked_at is null
      and not internal.phone_number_banned(p.phone))
    or not exists(select 1 from private.verification_localities l join private.visit_cities v on v.city_id=l.city_id where l.owner_id=p_owner) then
    raise exception 'this account is not ready for a shop visit' using errcode='PT409',detail='posting_route_not_ready'; end if;
  insert into private.evidence_cases(subject_id,kind) values(p_owner,'posting_route') returning id into visit;
  insert into private.posting_route_cases(id,owner_id,invited_by) values(visit,p_owner,actor);
  perform internal.join_posting_route_case(visit,p_owner,actor,'oversight');
  insert into private.posting_route_case_events(case_id,event,actor_id) values(visit,'invited',actor);
  return jsonb_build_object('case_id',visit,'state','invited','version',1);
end;
$function$;
alter function internal.invite_posting_route_visit(uuid) owner to postgres;
revoke all on function internal.invite_posting_route_visit(uuid) from public, anon, authenticated, service_role;

-- 2. The owner writes down the shop. The number and the town are those checked
-- for the account; the owner types neither.
CREATE OR REPLACE FUNCTION internal.save_posting_route_visit_details(p_case uuid, p_version integer, p_name text, p_address text, p_premises text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); x private.posting_route_cases; shop text; place text;
begin
  if p_version is null then raise exception 'the version is required' using errcode='22023'; end if;
  x:=internal.lock_posting_route_case(p_case,p_version);
  actor:=internal.price_draft_actor();
  if x.owner_id<>actor then raise exception 'shop visit not found' using errcode='PT404'; end if;
  perform internal.assert_posting_route_visit_open(x.renewal_of is not null);
  if x.details_frozen_at is not null then
    raise exception 'this shop visit changed' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  if p_premises is null or p_premises not in('standalone_shop','mall_store') then
    raise exception 'a shop with its own premises is required' using errcode='22023'; end if;
  shop:=internal.posting_route_text(p_name,2,120); place:=internal.posting_route_text(p_address,5,300);
  if char_length(internal.posting_route_address_key(place))<5 then raise exception 'a full address is required' using errcode='22023'; end if;
  update private.posting_route_cases c set state='drafting',version=c.version+1,
    details=jsonb_build_object('name',shop,'address',place,'premises',p_premises) where c.id=x.id;
  insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,'details_saved',actor);
  return jsonb_build_object('case_id',x.id,'state','drafting','version',x.version+1);
end;
$function$;
alter function internal.save_posting_route_visit_details(uuid,integer,text,text,text) owner to postgres;
revoke all on function internal.save_posting_route_visit_details(uuid,integer,text,text,text) from public, anon, authenticated, service_role;

-- 3. The owner books an hour and agrees to the visit. From here what was written
-- down stays as it is. Another hour needs another choice of visitor.
CREATE OR REPLACE FUNCTION internal.book_posting_route_visit(p_case uuid, p_version integer, p_at timestamptz, p_consent text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); x private.posting_route_cases; number text; town text;
begin
  if p_version is null then raise exception 'the version is required' using errcode='22023'; end if;
  x:=internal.lock_posting_route_case(p_case,p_version);
  actor:=internal.price_draft_actor();
  if x.owner_id<>actor then raise exception 'shop visit not found' using errcode='PT404'; end if;
  perform internal.assert_posting_route_visit_open(x.renewal_of is not null);
  if x.state not in('drafting','booked') or x.identity_hmac is not null then
    raise exception 'this shop visit changed' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  if p_consent is null or p_consent !~ '^[a-z0-9][a-z0-9-]{0,39}$' then
    raise exception 'consent to the visit is required' using errcode='22023'; end if;
  perform internal.validate_seen_hour(p_at);
  if p_at>clock_timestamp()+interval '14 days' or p_at>=x.expires_at then
    raise exception 'choose an hour within 14 days' using errcode='22023'; end if;
  if (select count(*) from private.posting_route_case_events e where e.case_id=x.id and e.event in('booked','rebooked'))>=4 then
    raise exception 'this visit was moved too often' using errcode='PT429'; end if;
  select p.phone into number from private.verification_phone_proofs p where p.owner_id=actor and p.revoked_at is null;
  select l.city_id into town from private.verification_localities l join private.visit_cities v on v.city_id=l.city_id where l.owner_id=actor;
  if number is null or town is null or internal.phone_number_banned(number) then
    raise exception 'this account is not ready for a shop visit' using errcode='PT409',detail='posting_route_not_ready'; end if;
  perform pg_catalog.pg_advisory_xact_lock(9325,(extract(epoch from p_at)/3600)::integer);
  if p_at=any(internal.unavailable_viewing_hours(actor,null,x.id,false))
    -- Visits of that hour that still wait for a visitor each need one too.
    or not internal.posting_route_hour_fits(x.id||array(select c.id from private.posting_route_cases c
      where c.ended_at is null and c.id<>x.id and c.visit_at=p_at and c.visitor_id is null
        -- one that nobody can do any more holds up nobody else
        and exists(select 1 from internal.posting_route_visitors(c.id,c.owner_id,p_at)) order by c.id),'{}',p_at) then
    raise exception 'appointment conflict' using errcode='PT409',detail='posting_route_hour_taken'; end if;
  perform internal.void_posting_route_visit(x.id);
  update private.posting_route_cases c set state='booked',version=c.version+1,visit_at=p_at,visitor_id=null,consent_version=p_consent,
    consent_at=clock_timestamp(),details_frozen_at=clock_timestamp(),details=(c.details-'phone'-'city_id')||jsonb_build_object('phone',number,'city_id',town)
    where c.id=x.id;
  insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,case when x.state='booked' then 'rebooked' else 'booked' end,actor);
  return jsonb_build_object('case_id',x.id,'state','booked','version',x.version+1,'visit_at',p_at);
end;
$function$;
alter function internal.book_posting_route_visit(uuid,integer,timestamp with time zone,text) owner to postgres;
revoke all on function internal.book_posting_route_visit(uuid,integer,timestamp with time zone,text) from public, anon, authenticated, service_role;

-- 4. An administrator who never visits chooses who goes.
CREATE OR REPLACE FUNCTION internal.choose_posting_route_visitor(p_case uuid, p_version integer, p_visitor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:configure'); x private.posting_route_cases; waiting uuid[];
begin
  if p_version is null then raise exception 'the version is required' using errcode='22023'; end if;
  x:=internal.lock_posting_route_case(p_case,p_version);
  actor:=internal.staff_actor('posting_route:configure');
  perform internal.assert_posting_route_visit_open(x.renewal_of is not null);
  perform internal.join_posting_route_case(x.id,x.owner_id,actor,'oversight');
  if p_visitor is null or p_visitor=actor then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  if x.state<>'booked' or x.visit_at<=clock_timestamp() or x.identity_hmac is not null then
    raise exception 'this shop visit changed' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  -- One running approval for one address in a town: known before anybody travels.
  if exists(select 1 from private.posting_route_permissions r where r.ended_at is null and r.owner_id<>x.owner_id and r.city_id=x.details->>'city_id'
      and r.address_key=internal.posting_route_address_key(x.details->>'address')) then
    raise exception 'another approved shop has this address' using errcode='PT409',detail='posting_route_same_address'; end if;
  perform internal.join_posting_route_case(x.id,x.owner_id,p_visitor,'gathering');
  perform pg_catalog.pg_advisory_xact_lock(9325,(extract(epoch from x.visit_at)/3600)::integer);
  if not exists(select 1 from internal.posting_route_visitors(x.id,x.owner_id,x.visit_at) v where v=p_visitor) then
    raise exception 'appointment conflict' using errcode='PT409',detail='posting_route_hour_taken'; end if;
  -- Not the one person another visit of that hour needs, while somebody else can
  -- go. Who was chosen here before is free again.
  update private.posting_route_cases c set visitor_id=null where c.id=x.id;
  waiting:=array(select c.id from private.posting_route_cases c
    where c.ended_at is null and c.id<>x.id and c.visit_at=x.visit_at and c.visitor_id is null order by c.id);
  if not internal.posting_route_hour_fits(waiting,array[p_visitor],x.visit_at) and internal.posting_route_hour_fits(x.id||waiting,'{}',x.visit_at) then
    raise exception 'another visit needs this visitor' using errcode='PT409',detail='posting_route_visitor_needed'; end if;
  perform internal.void_posting_route_visit(x.id);
  update private.posting_route_cases c set visitor_id=p_visitor,version=c.version+1 where c.id=x.id;
  insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,'visitor_chosen',actor);
  return jsonb_build_object('case_id',x.id,'state','booked','version',x.version+1,'visitor_id',p_visitor);
end;
$function$;
alter function internal.choose_posting_route_visitor(uuid,integer,uuid) owner to postgres;
revoke all on function internal.choose_posting_route_visitor(uuid,integer,uuid) from public, anon, authenticated, service_role;

-- 5. At the shop the owner confirms who is there and shows a code. Only its
-- digest is kept; the newest one counts.
CREATE OR REPLACE FUNCTION internal.show_posting_route_code(p_case uuid, p_version integer, p_visitor uuid, p_digest text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); x private.posting_route_cases; now_at timestamptz; code private.posting_route_case_codes;
begin
  if p_digest is null or p_digest !~ '^[0-9a-f]{64}$' then raise exception 'a code is required' using errcode='22023'; end if;
  if p_version is null then raise exception 'the version is required' using errcode='22023'; end if;
  x:=internal.lock_posting_route_case(p_case,p_version);
  actor:=internal.price_draft_actor(); now_at:=clock_timestamp();
  if x.owner_id<>actor then raise exception 'shop visit not found' using errcode='PT404'; end if;
  perform internal.assert_posting_route_visit_open(x.renewal_of is not null);
  now_at:=clock_timestamp();
  if x.state<>'booked' or x.visitor_id is null or x.visitor_id is distinct from p_visitor or x.identity_hmac is not null
    or now_at<x.visit_at or now_at>=x.visit_at+interval '1 hour' then
    raise exception 'the visit is not now' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  if (select count(*) from private.posting_route_case_events e where e.case_id=x.id and e.event='code_shown' and e.created_at>=x.visit_at)>=10 then
    raise exception 'too many codes' using errcode='PT429'; end if;
  delete from private.posting_route_case_entries e where e.case_id=x.id;
  delete from private.posting_route_case_codes c where c.case_id=x.id;
  insert into private.posting_route_case_codes(case_id,case_version,visitor_id,owner_session,digest,created_at,expires_at)
    values(x.id,x.version,x.visitor_id,(auth.jwt()->>'session_id')::uuid,p_digest,now_at,least(now_at+interval '15 minutes',x.visit_at+interval '1 hour')) returning * into code;
  insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,'visitor_confirmed',actor),(x.id,'code_shown',actor);
  return jsonb_build_object('case_id',x.id,'code_id',code.id,'expires_at',code.expires_at);
end;
$function$;
alter function internal.show_posting_route_code(uuid,integer,uuid,text) owner to postgres;
revoke all on function internal.show_posting_route_code(uuid,integer,uuid,text) from public, anon, authenticated, service_role;

-- 6. The visitor scans it. A wrong try is kept, so it answers instead of failing:
-- five a visit, whatever code is shown.
CREATE OR REPLACE FUNCTION internal.use_posting_route_code(p_case uuid, p_version integer, p_digest text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:review'); x private.posting_route_cases; now_at timestamptz; word text; used uuid;
begin
  if p_version is null then raise exception 'the version is required' using errcode='22023'; end if;
  x:=internal.lock_posting_route_case(p_case,p_version);
  actor:=internal.staff_actor('posting_route:review'); now_at:=clock_timestamp();
  if x.visitor_id is distinct from actor then raise exception 'shop visit not found' using errcode='PT404'; end if;
  perform internal.assert_posting_route_visit_open(x.renewal_of is not null);
  perform internal.join_posting_route_case(x.id,x.owner_id,actor,'gathering');
  now_at:=clock_timestamp();
  if x.state<>'booked' or x.identity_hmac is not null or now_at<x.visit_at or now_at>=x.visit_at+interval '1 hour' then
    raise exception 'the visit is not now' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  if (select count(*) from private.posting_route_case_events e where e.case_id=x.id and e.event='code_refused' and e.created_at>=x.visit_at)>=5 then
    return jsonb_build_object('status','stopped'); end if;
  update private.posting_route_case_codes c set used_at=now_at,visitor_session=(auth.jwt()->>'session_id')::uuid
    where c.case_id=x.id and c.case_version=x.version and c.visitor_id=actor and c.used_at is null and c.expires_at>now_at and c.digest=p_digest
    returning c.id into used;
  if used is null then
    insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,'code_refused',actor);
    return jsonb_build_object('status','refused'); end if;
  word:=coalesce(x.visit_word,(array['BAOBAB','PROTEA','KUDU','IMPALA','AMBER','RIVER','THUNDER','MARULA','ROOIBOS','DASSIE','SPRING','COPPER'])
    [1+(get_byte(uuid_send(gen_random_uuid()),0)%12)]||' '||(1000+(('x'||substr(md5(gen_random_uuid()::text),1,7))::bit(28)::integer%9000))::text);
  update private.posting_route_cases c set visit_word=word where c.id=x.id;
  insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,'code_used',actor);
  return jsonb_build_object('status','used','code_id',used,'word',word);
end;
$function$;
alter function internal.use_posting_route_code(uuid,integer,text) owner to postgres;
revoke all on function internal.use_posting_route_code(uuid,integer,text) from public, anon, authenticated, service_role;

-- 7. Owner and visitor each type the number from the document. The website's
-- server makes the fingerprint and throws the number away; only the server may
-- call this, with the person and the session it checked, and with the code and
-- the version the person had on screen: an entry that arrives late counts for
-- nothing. Nobody learns more than "the same" or "not the same".
CREATE OR REPLACE FUNCTION internal.record_posting_route_id_entry(p_case uuid, p_version integer, p_code uuid, p_actor uuid, p_session uuid, p_fingerprint text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare x private.posting_route_cases; code private.posting_route_case_codes; me text; other text; now_at timestamptz;
begin
  if p_version is null or p_code is null or p_actor is null or p_session is null or p_fingerprint is null or p_fingerprint !~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$' then
    raise exception 'a checked entry is required' using errcode='22023'; end if;
  x:=internal.lock_posting_route_case(p_case,p_version); now_at:=clock_timestamp();
  me:=case p_actor when x.owner_id then 'owner' when x.visitor_id then 'visitor' end;
  if me is null then raise exception 'shop visit not found' using errcode='PT404'; end if;
  perform internal.assert_posting_route_visit_open(x.renewal_of is not null);
  -- Nothing below waits for anybody: the time is of now.
  perform internal.join_posting_route_case(x.id,x.owner_id,x.visitor_id,'gathering');
  now_at:=clock_timestamp();
  select * into code from private.posting_route_case_codes c where c.id=p_code and c.case_id=x.id and c.case_version=x.version
    and c.visitor_id=x.visitor_id and c.used_at is not null and c.expires_at>now_at;
  -- Both are still signed in as they were when the code was shown and scanned.
  if not found or x.state<>'booked' or x.identity_hmac is not null or now_at<x.visit_at or now_at>=x.visit_at+interval '1 hour'
    or p_session<>(case me when 'owner' then code.owner_session else code.visitor_session end)
    or (select count(*) from auth.sessions s where s.aal='aal2' and (s.not_after is null or s.not_after>now_at)
      and ((s.id=code.owner_session and s.user_id=x.owner_id) or (s.id=code.visitor_session and s.user_id=x.visitor_id)))<>2
    or (select count(*) from private.current_account_access a where a.id in(x.owner_id,x.visitor_id))<>2 then
    raise exception 'show a new code' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  if (select count(*) from private.posting_route_case_events e where e.case_id=x.id and e.event in('id_mismatch','id_conflict') and e.created_at>=x.visit_at)>=3
    or (select count(*) from private.posting_route_case_events e join private.posting_route_cases c on c.id=e.case_id
      where c.owner_id=x.owner_id and e.event in('id_mismatch','id_conflict') and e.created_at>now_at-interval '24 hours')>=5 then
    return jsonb_build_object('status','stopped'); end if;
  insert into private.posting_route_case_entries(case_id,side,case_version,code_id,session_id,identity_hmac,expires_at)
    values(x.id,me,x.version,code.id,p_session,p_fingerprint,code.expires_at)
    on conflict(case_id,side) do update set identity_hmac=excluded.identity_hmac,case_version=excluded.case_version,code_id=excluded.code_id,
      session_id=excluded.session_id,expires_at=excluded.expires_at;
  select e.identity_hmac into other from private.posting_route_case_entries e where e.case_id=x.id and e.side<>me
    and e.case_version=x.version and e.code_id=code.id and e.expires_at>now_at;
  if other is null then return jsonb_build_object('status','waiting'); end if;
  delete from private.posting_route_case_entries e where e.case_id=x.id;
  if other<>p_fingerprint then
    insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,'id_mismatch',p_actor);
    return jsonb_build_object('status','different'); end if;
  -- The number of somebody who works on this visit confirms nobody: staff see why.
  if exists(select 1 from private.posting_route_case_people p where p.case_id=x.id and internal.posting_route_own_identity(p.staff_id,p_fingerprint)) then
    insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,'id_conflict',p_actor);
    return jsonb_build_object('status','different'); end if;
  update private.posting_route_cases c set identity_hmac=p_fingerprint where c.id=x.id;
  insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,'id_matched',p_actor);
  return jsonb_build_object('status','same');
end;
$function$;
alter function internal.record_posting_route_id_entry(uuid,integer,uuid,uuid,uuid,text) owner to postgres;
revoke all on function internal.record_posting_route_id_entry(uuid,integer,uuid,uuid,uuid,text) from public, anon, authenticated, service_role;

-- The visitor's own visit after the numbers were the same, until the report.
CREATE OR REPLACE FUNCTION internal.posting_route_visit_in_hand(p_case uuid)
 RETURNS private.posting_route_cases
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:review'); x private.posting_route_cases;
begin
  x:=internal.lock_posting_route_case(p_case,null);
  actor:=internal.staff_actor('posting_route:review');
  if x.visitor_id is distinct from actor then raise exception 'shop visit not found' using errcode='PT404'; end if;
  perform internal.join_posting_route_case(x.id,x.owner_id,actor,'gathering');
  if x.state<>'booked' or x.identity_hmac is null or clock_timestamp()>=x.visit_at+interval '3 hours' then
    raise exception 'the visit is not now' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  return x;
end;
$function$;
alter function internal.posting_route_visit_in_hand(uuid) owner to postgres;
revoke all on function internal.posting_route_visit_in_hand(uuid) from public, anon, authenticated, service_role;

-- 8. Photos, only after that.
CREATE OR REPLACE FUNCTION internal.reserve_posting_route_photo(p_case uuid, p_digest text, p_mime text, p_owner_shown boolean, p_lat numeric, p_lng numeric)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare x private.posting_route_cases; art private.evidence_artifacts; seen private.posting_route_case_photos;
begin
  if p_digest is null or p_digest !~ '^[0-9a-f]{64}$' or p_owner_shown is null or p_mime is null or p_mime not in('image/jpeg','image/png','image/webp')
    or (p_lat is null)<>(p_lng is null) or p_lat not between -90 and 90 or p_lng not between -180 and 180 then
    raise exception 'valid visit photograph required' using errcode='22023'; end if;
  x:=internal.posting_route_visit_in_hand(p_case);
  perform internal.assert_posting_route_visit_open(x.renewal_of is not null);
  select * into seen from private.posting_route_case_photos p where p.case_id=x.id and p.content_digest=p_digest;
  if found then
    select * into art from private.evidence_artifacts a where a.id=seen.artifact_id;
    if seen.visitor_id<>x.visitor_id or seen.mime<>p_mime or seen.owner_shown<>p_owner_shown or art.state not in('intent','uploaded','clean') then
      raise exception 'photo upload no longer available' using errcode='PT409'; end if;
    return jsonb_build_object('artifact_id',art.id,'owner_id',x.owner_id,'completed',art.state='clean');
  end if;
  if (select count(*) from private.evidence_artifacts a where a.case_id=x.id and a.created_at>=x.visit_at)>=20
    or (select count(*) from private.posting_route_case_photos p where p.case_id=x.id)>=12 then
    raise exception 'visit photo limit reached' using errcode='PT429'; end if;
  insert into private.evidence_artifacts(case_id,owner_id,purpose,object_key)
    values(x.id,x.owner_id,'route_visit_photo','evidence/'||x.id||'/'||gen_random_uuid()) returning * into art;
  insert into private.posting_route_case_photos(artifact_id,case_id,case_version,visitor_id,content_digest,mime,owner_shown,latitude,longitude)
    values(art.id,x.id,x.version,x.visitor_id,p_digest,p_mime,p_owner_shown,p_lat,p_lng);
  insert into private.posting_route_case_events(case_id,event,actor_id,artifact_id) values(x.id,'photo_added',x.visitor_id,art.id);
  return jsonb_build_object('artifact_id',art.id,'owner_id',x.owner_id,'completed',false);
end;
$function$;
alter function internal.reserve_posting_route_photo(uuid,text,text,boolean,numeric,numeric) owner to postgres;
revoke all on function internal.reserve_posting_route_photo(uuid,text,text,boolean,numeric,numeric) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.remove_posting_route_photo(p_case uuid, p_artifact uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare x private.posting_route_cases;
begin
  x:=internal.posting_route_visit_in_hand(p_case);
  delete from private.posting_route_case_photos p where p.case_id=x.id and p.artifact_id=p_artifact;
  if not found then raise exception 'photo not available' using errcode='PT404'; end if;
  update private.evidence_artifacts a set retain_until=clock_timestamp() where a.id=p_artifact and a.state in('uploaded','clean','rejected');
  insert into private.posting_route_case_events(case_id,event,actor_id,artifact_id) values(x.id,'photo_removed',x.visitor_id,p_artifact);
  return jsonb_build_object('artifact_id',p_artifact,'removed',true);
end;
$function$;
alter function internal.remove_posting_route_photo(uuid,uuid) owner to postgres;
revoke all on function internal.remove_posting_route_photo(uuid,uuid) from public, anon, authenticated, service_role;

-- 9. The visitor reports what was seen, or refuses, with a set reason. Nobody can
-- overrule a refusal: the visit has ended.
CREATE OR REPLACE FUNCTION internal.report_posting_route_visit(p_case uuid, p_version integer, p_report jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare x private.posting_route_cases; person text; notes text; now_at timestamptz;
begin
  if p_report is null or jsonb_typeof(p_report)<>'object' or octet_length(p_report::text)>8000
    or exists(select 1 from jsonb_object_keys(p_report) k where k not in('name','same_person','word_visible','no_id_in_photos','control','premises','notes'))
    or coalesce(p_report->>'control','') not in('registration','lease','licence','supplier_papers','staff_or_neighbours')
    or coalesce(p_report->>'premises','') not in('standalone_shop','mall_store')
    or p_report->'same_person' is distinct from 'true'::jsonb or p_report->'word_visible' is distinct from 'true'::jsonb
    or p_report->'no_id_in_photos' is distinct from 'true'::jsonb then
    raise exception 'a complete visit report is required' using errcode='22023'; end if;
  person:=internal.posting_route_text(p_report->>'name',2,200);
  if nullif(btrim(p_report->>'notes'),'') is not null then notes:=internal.posting_route_text(p_report->>'notes',1,1000); end if;
  x:=internal.posting_route_visit_in_hand(p_case); now_at:=clock_timestamp();
  perform internal.assert_posting_route_visit_open(x.renewal_of is not null);
  if x.version is distinct from p_version then
    raise exception 'this shop visit changed' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  if p_report->>'premises' is distinct from x.details->>'premises' then
    raise exception 'the shop is not as written down' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  if (select count(*) from private.posting_route_case_photos p join private.evidence_artifacts a on a.id=p.artifact_id
      where p.case_id=x.id and p.case_version=x.version and a.state='clean' and a.content_sha256=p.content_digest)<3
    or not exists(select 1 from private.posting_route_case_photos p join private.evidence_artifacts a on a.id=p.artifact_id
      where p.case_id=x.id and p.case_version=x.version and p.owner_shown and a.state='clean' and a.content_sha256=p.content_digest) then
    raise exception 'three photographs, one with the owner, are required' using errcode='PT409',detail='posting_route_photos'; end if;
  update private.posting_route_cases c set state='visited',version=c.version+1,confirmed_name=person,reported_at=now_at,
    report=jsonb_build_object('control',p_report->>'control','premises',p_report->>'premises','notes',notes,
      'photo_without_place',exists(select 1 from private.posting_route_case_photos p where p.case_id=x.id and p.latitude is null)) where c.id=x.id;
  delete from private.posting_route_case_codes c where c.case_id=x.id;
  insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,'reported',x.visitor_id);
  return jsonb_build_object('case_id',x.id,'state','visited','version',x.version+1);
end;
$function$;
alter function internal.report_posting_route_visit(uuid,integer,jsonb) owner to postgres;
revoke all on function internal.report_posting_route_visit(uuid,integer,jsonb) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.refuse_posting_route_visit(p_case uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:review'); x private.posting_route_cases;
begin
  if p_reason is null or p_reason not in('nobody_there','not_the_shop','not_the_person','no_control_shown','no_document','unsafe') then
    raise exception 'a reason is required' using errcode='22023'; end if;
  x:=internal.lock_posting_route_case(p_case,null);
  actor:=internal.staff_actor('posting_route:review');
  if x.visitor_id is distinct from actor then raise exception 'shop visit not found' using errcode='PT404'; end if;
  if x.state<>'booked' or clock_timestamp()<x.visit_at then
    raise exception 'the visit is not now' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,'visitor_refused',actor);
  perform internal.end_posting_route_case(x.id,'refused','visitor_'||p_reason,actor);
  return jsonb_build_object('case_id',x.id,'state','refused');
end;
$function$;
alter function internal.refuse_posting_route_visit(uuid,text) owner to postgres;
revoke all on function internal.refuse_posting_route_visit(uuid,text) from public, anon, authenticated, service_role;

-- 10. The owner can stop at any time; an administrator can end a visit with a set
-- reason. Both work whatever the route is set to.
CREATE OR REPLACE FUNCTION internal.cancel_posting_route_visit(p_case uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); x private.posting_route_cases;
begin
  x:=internal.lock_posting_route_case(p_case,null);
  actor:=internal.price_draft_actor();
  if x.owner_id<>actor then raise exception 'shop visit not found' using errcode='PT404'; end if;
  perform internal.end_posting_route_case(x.id,'cancelled','owner',actor);
  return jsonb_build_object('case_id',x.id,'state','cancelled');
end;
$function$;
alter function internal.cancel_posting_route_visit(uuid) owner to postgres;
revoke all on function internal.cancel_posting_route_visit(uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.end_posting_route_visit(p_case uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:configure'); x private.posting_route_cases;
begin
  if p_reason is null or p_reason not in('no_visitor','not_confirmed','invited_by_mistake','risk') then
    raise exception 'a reason is required' using errcode='22023'; end if;
  x:=internal.lock_posting_route_case(p_case,null);
  actor:=internal.staff_actor('posting_route:configure');
  -- Never whoever gathers on this visit, or is linked to the account.
  perform internal.join_posting_route_case(x.id,x.owner_id,actor,'oversight');
  perform internal.end_posting_route_case(x.id,'refused','staff_'||p_reason,actor);
  return jsonb_build_object('case_id',x.id,'state','refused');
end;
$function$;
alter function internal.end_posting_route_visit(uuid,text) owner to postgres;
revoke all on function internal.end_posting_route_visit(uuid,text) from public, anon, authenticated, service_role;


commit;
