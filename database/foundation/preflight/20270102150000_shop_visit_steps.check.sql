-- Read-only preflight for updates/20270102150000_shop_visit_steps.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It needs 20270102120000_shop_visit_cases.sql.
-- It changes nothing: the first statement makes the transaction read only, so
-- Postgres refuses any write. Apply the update only when the summary is the
-- only row and starts with "shop visit steps: update not applied". After the
-- update it starts with "shop visit steps: already applied". Until a later
-- update opens a route, both counts are 0.
do $$begin
  set transaction read only;
end$$;
with functions(signature,reviewed,applied,definer,member,volatility) as (values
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
), found as (
  select f.*,(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(f.signature)) as body,
    to_regprocedure(f.signature) is null or not (not exists(select 1 from pg_proc p where p.oid=to_regprocedure(f.signature)
        and pg_get_userbyid(p.proowner)='postgres' and p.prosecdef=f.definer and not p.proisstrict
        and p.provolatile=substr(f.volatility,case when md5(replace(p.prosrc,E'\r\n',E'\n'))=f.applied then 2 else 1 end,1)::"char"
        and p.proconfig=array['search_path=pg_catalog'])
      or exists(select 1 from (values('anon'),('authenticated'),('service_role')) r(role)
        where has_function_privilege(r.role,to_regprocedure(f.signature),'execute') <> (f.member=r.role)
          or has_function_privilege(r.role,to_regprocedure(f.signature),'execute with grant option'))) as settings_ok
  from functions f
), catalogue as (
  select (select md5(string_agg(x.line,E'\n' order by x.line collate "C")) from (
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
        where c.relnamespace='private'::regnamespace and c.relname='frontend_staff_nonpayment_audit_events') x) as tables
), state as (
  select bool_and(f.settings_ok) as settings_ok,bool_and(f.body is not distinct from f.reviewed) as waiting,
    bool_and(f.body is not distinct from f.applied) as done,(select c.tables from catalogue c) as tables,
    (select count(*) from private.posting_route_permissions) as approvals,
    (select count(*) from private.posting_route_settings x where x.mode<>'off') as open_routes
  from found f
)
select 'summary' as kind,
  'shop visit steps: ' || case when s.settings_ok and s.done and s.tables='6e63036ddc872356b29cfcebe9b44e54' then 'already applied'
      when s.settings_ok and s.waiting and s.tables='6e63036ddc872356b29cfcebe9b44e54' and s.approvals=0 and s.open_routes=0 then 'update not applied'
      else 'unexpected state' end
    || '; approvals: ' || s.approvals || '; open routes: ' || s.open_routes as detail
from state s
union all
select 'problem',f.signature||' is neither the reviewed body nor the update''s (md5 '||coalesce(f.body,'missing')||'); do not apply the update'
  from found f where f.body is distinct from f.reviewed and f.body is distinct from f.applied
union all
select 'problem','the settings or grants of '||f.signature||' were changed; do not apply the update' from found f where not f.settings_ok
union all
select 'problem','the tables, triggers or the staff history view are not as expected ('||coalesce(s.tables,'missing')||'); do not apply the update'
  from state s where (s.done and s.tables is distinct from '6e63036ddc872356b29cfcebe9b44e54') or (s.waiting and s.tables is distinct from '6e63036ddc872356b29cfcebe9b44e54');
