-- Read-only preflight for updates/20270102120000_shop_visit_cases.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It needs 20270102090000_posting_route_stops.sql.
-- It changes nothing: the first statement makes the transaction read only, so
-- Postgres refuses any write. Apply the update only when the summary is the
-- only row and starts with "shop visit cases: update not applied". After the
-- update it starts with "shop visit cases: already applied". Until a later
-- update opens a route, both counts are 0.
do $$begin
  set transaction read only;
end$$;
with functions(signature,reviewed,applied,definer,member,volatility) as (values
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
  'shop visit cases: ' || case when s.settings_ok and s.done and s.tables='6e63036ddc872356b29cfcebe9b44e54' then 'already applied'
      when s.settings_ok and s.waiting and s.tables='15b523d893ac47fab9094ed98fb9c9b8' and s.approvals=0 and s.open_routes=0 then 'update not applied'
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
  from state s where (s.done and s.tables is distinct from '6e63036ddc872356b29cfcebe9b44e54') or (s.waiting and s.tables is distinct from '15b523d893ac47fab9094ed98fb9c9b8');
