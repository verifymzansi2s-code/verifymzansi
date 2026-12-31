-- Read-only preflight for updates/20261231141500_posting_route_slots.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It needs 20261231002500_posting_route_gate.sql.
-- It changes nothing: the first statement makes the transaction read only, so
-- Postgres refuses any write. Apply the update only when the summary is the
-- only row and starts with "posting route slots: update not applied". After the
-- update it starts with "posting route slots: already applied". Until a later
-- update opens a route, both counts are 0.
do $$begin
  set transaction read only;
end$$;
with functions(signature,reviewed,applied,definer,member,volatility) as (values
    ('internal.individual_slot_limit(text)','90ecd5c02572cc9831468458f3ae0e2d','5aeed8d49288da50d83bfa6c01a0f529',false,'','s'),
    ('internal.start_slot_checkout(uuid,integer,bigint,boolean)','c8035d1400d4786ded224cbfda9b0864','b4d7599ec3f88d717b6b3c94076cda8f',true,'authenticated','v'),
    ('internal.start_slot_renewal_checkout(uuid[],uuid,bigint,boolean)','4c9ceef45be61e47ec685d82e8392c96','43753291c537bd67e1f0716abf0585f3',true,'authenticated','v'),
    ('internal.claim_checkout_request(uuid,uuid)','d4888cb474ab79f2743c63d5adb52912','2e512adb70d9cdfeb5ae6ae6718cf6ef',true,'service_role','v'),
    ('internal.complete_checkout_request(uuid,uuid,uuid,text,text)','d392cd27ab1a56d820b917a27118f150','7cf7e2229f0c070c24c6c2f0b02e44d6',true,'service_role','v'),
    ('internal.entitlement_for_post_eligible(uuid,uuid,uuid)','d3861dfcebe2d7e1d6955a0c549b2db3','c614a7acabc34fe57b3d65d1b49b177d',false,'','v'),
    ('internal.manage_plan_member(uuid,text,text)','257a749908ba50efc7f86f77ce1702ff','a91dc526fd1bbf012e69c7f1deb1a207',true,'authenticated','v'),
    ('internal.add_lost_days(text,integer,text,uuid,uuid[])','8ea78c5bb7a5424cbde83df0b976daf0','cc97e74de03eb12f68132ed1254e84ef',true,'authenticated','v'),
    ('internal.apply_provider_event(jsonb)','db7c1a08b3373651082bbad3162787e2','4d688ed1c31a0ea064068b09a268d172',true,'service_role','v'),
    ('internal.activate_staff_paid_payment(uuid,text)','d72247d95bd24c8bb67c0f6758378e0e','e92b285ac7cd262e760e3086fb3c0ee9',true,'authenticated','v'),
    ('internal.get_my_slots()','6e3a3149cf2576ae2d66ab085cc8da58','be3f22e7b6b6d201235a3cec14b35995',true,'authenticated','v'),
    ('internal.get_my_slots_v2()','ccd8613df13112af02b3d062cc0ea486','8ff116ec778d74095440e0e091a9a491',true,'authenticated','v'),
    ('internal.get_my_frontend_posting_allowance_v2(text)','76cb38d3421bb1910b1cd40a2d85082c','74dcf31e4b6302b3380e63826c929b95',true,'authenticated','v'),
    ('internal.get_my_intro_trial()','150c9920805cf4d9abbf992e7c1260ee','4a373ec1ae1640d12443df08e9b19dbd',true,'authenticated','v'),
    ('internal.current_verified_identity(uuid)','21ddcbe302db51a56431583aedae6957',null,false,'','v'),
    ('internal.posting_permission_key(uuid,uuid)','ee441ba79668a66eaae5900c597001d9',null,false,'','v'),
    ('internal.individual_slot_identity(uuid)','4e4552c83cb629e96f1300060eeff16b',null,false,'','s'),
    ('internal.slot_chain_last_end(uuid)','b1751aee92ddb5d65ed0c95a0bc1b8ea',null,false,'','s'),
    ('internal.lock_evidence_subject(uuid)','3ef77cf81542607c0ba91f6687255f01',null,false,'','v'),
    ('internal.slot_limit_key(uuid)',null,'1c6f86c48a2aee77dd7a830c9edba7d2',false,'','v'),
    ('internal.slot_approval_ends(uuid)',null,'0d275aee161c90cae95ed61cdf284529',false,'','v'),
    ('internal.slot_payment_refusal(uuid,interval)',null,'762957a90b58c73e62cfc6df8fcb1751',false,'','v'),
    ('internal.assert_slot_payment_allowed(uuid,interval)',null,'4bdd9b4010a68a0c414748cc4b076da6',false,'','v'),
    ('internal.lock_route_buyer(uuid)',null,'32f911c501ad95982f6269f049c81a20',false,'','v')
), found as (
  select f.*,(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(f.signature)) as body,
    to_regprocedure(f.signature) is null or not (not exists(select 1 from pg_proc p where p.oid=to_regprocedure(f.signature)
        and pg_get_userbyid(p.proowner)='postgres' and p.prosecdef=f.definer and not p.proisstrict
        and p.provolatile=f.volatility::"char" and p.proconfig=array['search_path=pg_catalog'])
      or exists(select 1 from (values('anon'),('authenticated'),('service_role')) r(role)
        where has_function_privilege(r.role,to_regprocedure(f.signature),'execute') <> (f.member=r.role)
          or has_function_privilege(r.role,to_regprocedure(f.signature),'execute with grant option'))) as settings_ok
  from functions f
), checks as (
  select count(*) as closed from (values
      ('private.posting_route_settings','posting_route_settings_mode_check','CHECK ((mode = ''off''::text))'),
      ('private.posting_route_mode_events','posting_route_mode_events_to_mode_check','CHECK ((to_mode = ''off''::text))')
    ) v(name,constraint_name,definition)
    join pg_constraint c on c.conrelid=to_regclass(v.name) and c.conname=v.constraint_name
      and c.convalidated and pg_get_constraintdef(c.oid)=v.definition
), state as (
  select bool_and(f.settings_ok) as settings_ok,
    bool_and(f.body is not distinct from f.reviewed) as waiting,
    bool_and(f.body is not distinct from coalesce(f.applied,f.reviewed)) as done,
    bool_and(f.body is not distinct from f.reviewed or f.body is not distinct from coalesce(f.applied,f.reviewed)) as known,
    (select c.closed=2 from checks c) as closed
  from found f
)
select 'summary' as kind,
  'posting route slots: ' || case when s.settings_ok and s.done and s.closed then 'already applied'
      when s.settings_ok and s.waiting and s.closed then 'update not applied' else 'unexpected state' end
    || '; approvals: ' || (select count(*) from private.posting_route_permissions)
    || '; open routes: ' || (select count(*) from private.posting_route_settings x where x.mode<>'off') as detail
from state s
union all
select 'problem',f.signature||' is neither the reviewed body nor the update''s (md5 '||coalesce(f.body,'missing')
    ||'); do not apply the update'
  from found f where f.body is distinct from f.reviewed and f.body is distinct from coalesce(f.applied,f.reviewed)
union all
select 'problem','the settings or grants of '||f.signature||' were changed; do not apply the update'
  from found f where not f.settings_ok
union all
select 'problem','only part of the update is present; do not apply the update'
  from state s where s.known and not s.waiting and not s.done
union all
select 'problem','a later update replaced a check that allows only off; do not apply the update'
  from state s where not s.closed;
