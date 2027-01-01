-- Read-only preflight for updates/20261231203000_posting_route_blocks.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It needs 20261231141500_posting_route_slots.sql.
-- It changes nothing: the first statement makes the transaction read only, so
-- Postgres refuses any write. Apply the update only when the summary is the
-- only row and starts with "posting route blocks: update not applied". After the
-- update it starts with "posting route blocks: already applied". Until a later
-- update opens a route, both counts are 0.
do $$begin
  set transaction read only;
end$$;
with functions(signature,reviewed,applied,definer,member,volatility) as (values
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
      ('internal.posting_route_identity_guard()',null::text,'45eb02c9448a42ab6be40bec572b7e9c',false,'','v'),
      ('internal.posting_route_fact_guard()',null::text,'1a2f4306723bf8ef19216525a014f909',false,'','v'),
      ('internal.posting_route_phone_guard()',null::text,'e8e9814e10fb3c12deea6beaf35f5682',false,'','v'),
      ('internal.posting_route_id_refused()',null::text,'f663fb83290f458d4d5361cf9ff8f6a2',false,'','v'),
      ('internal.posting_route_ban_effect()',null::text,'8bb033bfdf824ce4a306f77203b347eb',false,'','v')
), found as (
  select f.*,(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(f.signature)) as body,
    to_regprocedure(f.signature) is null or not (not exists(select 1 from pg_proc p where p.oid=to_regprocedure(f.signature)
        and pg_get_userbyid(p.proowner)='postgres' and p.prosecdef=f.definer and not p.proisstrict
        and p.provolatile=f.volatility::"char" and p.proconfig=array['search_path=pg_catalog'])
      or exists(select 1 from (values('anon'),('authenticated'),('service_role')) r(role)
        where has_function_privilege(r.role,to_regprocedure(f.signature),'execute') <> (f.member=r.role)
          or has_function_privilege(r.role,to_regprocedure(f.signature),'execute with grant option'))) as settings_ok
  from functions f
), catalogue as (
  select (select md5(string_agg(x.line,E'\n' order by x.line collate "C")) from (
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
          or t.tgname in ('posting_route_permission_guard','posting_route_identity_guard','posting_route_fact_guard','posting_route_phone_guard','posting_route_check_refused','posting_route_check_returned','posting_route_ban','posting_route_ban_lifted'))) x) as tables
), state as (
  select bool_and(f.settings_ok) as settings_ok,bool_and(f.body is not distinct from f.reviewed) as waiting,
    bool_and(f.body is not distinct from f.applied) as done,(select c.tables from catalogue c) as tables,
    (select count(*) from private.posting_route_permissions) as approvals,
    (select count(*) from private.posting_route_settings x where x.mode<>'off') as open_routes
  from found f
)
select 'summary' as kind,
  'posting route blocks: ' || case when s.settings_ok and s.done and s.tables='dc39360b1a6ca027f8485bdb7bfbf74e' then 'already applied'
      when s.settings_ok and s.waiting and s.tables is null and s.approvals=0 and s.open_routes=0 then 'update not applied'
      else 'unexpected state' end
    || '; approvals: ' || s.approvals || '; open routes: ' || s.open_routes as detail
from state s
union all
select 'problem',f.signature||' is neither the reviewed body nor the update''s (md5 '||coalesce(f.body,'missing')||'); do not apply the update'
  from found f where f.body is distinct from f.reviewed and f.body is distinct from f.applied
union all
select 'problem','the settings or grants of '||f.signature||' were changed; do not apply the update' from found f where not f.settings_ok
union all
select 'problem','the new tables or triggers are missing or changed ('||coalesce(s.tables,'missing')||'); do not apply the update'
  from state s where (s.done and s.tables is distinct from 'dc39360b1a6ca027f8485bdb7bfbf74e') or (s.waiting and s.tables is not null);
