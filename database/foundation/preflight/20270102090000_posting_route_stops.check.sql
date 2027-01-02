-- Read-only preflight for updates/20270102090000_posting_route_stops.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It needs 20261231203000_posting_route_blocks.sql.
-- It changes nothing: the first statement makes the transaction read only, so
-- Postgres refuses any write. Apply the update only when the summary is the
-- only row and starts with "posting route stops: update not applied". After the
-- update it starts with "posting route stops: already applied". Until a later
-- update opens a route, both counts are 0.
do $$begin
  set transaction read only;
end$$;
with functions(signature,reviewed,applied,definer,member,volatility) as (values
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
        where c.relnamespace='private'::regnamespace and c.relname='frontend_staff_nonpayment_audit_events') x) as tables
), state as (
  select bool_and(f.settings_ok) as settings_ok,bool_and(f.body is not distinct from f.reviewed) as waiting,
    bool_and(f.body is not distinct from f.applied) as done,(select c.tables from catalogue c) as tables,
    (select count(*) from private.posting_route_permissions) as approvals,
    (select count(*) from private.posting_route_settings x where x.mode<>'off') as open_routes
  from found f
)
select 'summary' as kind,
  'posting route stops: ' || case when s.settings_ok and s.done and s.tables='7572ebbe35abc96792048481e98da380' then 'already applied'
      when s.settings_ok and s.waiting and s.tables='2926ae4bbc74f1c20465e28bdcf9485f' and s.approvals=0 and s.open_routes=0 then 'update not applied'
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
  from state s where (s.done and s.tables is distinct from '7572ebbe35abc96792048481e98da380') or (s.waiting and s.tables is distinct from '2926ae4bbc74f1c20465e28bdcf9485f');
