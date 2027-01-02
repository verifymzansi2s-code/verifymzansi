-- Read-only preflight for updates/20270102180000_shop_visit_approval.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It needs 20270102150000_shop_visit_steps.sql.
-- It changes nothing: the first statement makes the transaction read only, so
-- Postgres refuses any write. Apply the update only when the summary is the
-- only row and starts with "shop visit approval: update not applied". After the
-- update it starts with "shop visit approval: already applied". Until a later
-- update opens a route, both counts are 0.
do $$begin
  set transaction read only;
end$$;
with functions(signature,reviewed,applied,definer,member,volatility) as (values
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
      ('internal.posting_route_took_part(uuid,uuid,text)','75cb8c4685fb0e4aa22560fc34ef91dc','75cb8c4685fb0e4aa22560fc34ef91dc',false,'','vv'),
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
      ('internal.approve_posting_route_visit(uuid,integer)',null::text,'317703eee760e7649ca06f38313668f9',false,'','vv'),
      ('internal.invite_posting_route_renewal(uuid)',null::text,'10048654dc220b89c5b6657c7f26f460',false,'','vv'),
      ('internal.open_posting_route_phone_change(uuid,text)',null::text,'8816faf46ab3e86a539e5f6e92e8865d',false,'','vv'),
      ('internal.posting_route_phone_change_open(uuid)',null::text,'a1c1372eba80d7fc798134c1c611bb1a',false,'','vv'),
      ('internal.record_posting_route_spot_check(uuid,boolean,text)',null::text,'07ebe67cf3324aee57cc089481e8958f',false,'','vv'),
      ('internal.end_posting_route_approval(uuid,text)',null::text,'ce0ea353a413763a7edf3098b444c4a2',false,'','vv')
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
        where c.relnamespace='private'::regnamespace and c.relname='frontend_staff_nonpayment_audit_events') x) as tables
), state as (
  select bool_and(f.settings_ok) as settings_ok,bool_and(f.body is not distinct from f.reviewed) as waiting,
    bool_and(f.body is not distinct from f.applied) as done,(select c.tables from catalogue c) as tables,
    (select count(*) from private.posting_route_permissions) as approvals,
    (select count(*) from private.posting_route_settings x where x.mode<>'off') as open_routes
  from found f
)
select 'summary' as kind,
  'shop visit approval: ' || case when s.settings_ok and s.done and s.tables='285c3b258d0845149e26d398f0218b05' then 'already applied'
      when s.settings_ok and s.waiting and s.tables='d30ba5a1d29ec1074a2af4bcfbb1b6e3' and s.approvals=0 and s.open_routes=0 then 'update not applied'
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
  from state s where (s.done and s.tables is distinct from '285c3b258d0845149e26d398f0218b05') or (s.waiting and s.tables is distinct from 'd30ba5a1d29ec1074a2af4bcfbb1b6e3');
