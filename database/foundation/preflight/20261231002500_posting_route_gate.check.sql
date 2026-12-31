-- Read-only preflight for updates/20261231002500_posting_route_gate.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It needs 20261226024500_posting_route_base.sql.
-- It changes nothing: the first statement makes the transaction read only, so
-- Postgres refuses any write. Apply the update only when the summary is the
-- only row and starts with "posting route gate: update not applied". After the
-- update it starts with "posting route gate: already applied". Until a later
-- update opens a route, both counts are 0.
do $$begin
  set transaction read only;
end$$;
with functions(signature,reviewed,applied,definer,members) as (values
    ('internal.posting_permission_key(uuid,uuid)','fc183bc653418c022105aee875f664b3','ee441ba79668a66eaae5900c597001d9',false,false),
    ('internal.assert_posting_verification_ready(uuid,boolean)','45e28fa96d190f50aa15b1a106685680','757b549981a9a93dec929c81c890ef2b',false,false),
    ('internal.get_owner_verification_readiness()','59e8fdc69424e8aded2604ec92979f6c','961a48161dafda3327c51652257eaae9',true,true),
    ('internal.release_frontend_content_hold(uuid,integer,text)','c975e7b75ad113c28018d36477c953f7','099c9915eee1b29047add1d253953ef2',true,false),
    ('internal.current_verified_identity(uuid)','21ddcbe302db51a56431583aedae6957',null,false,false),
    ('internal.posting_route_mode(text)','7f16f23615938c078778aa959ae84131',null,false,false)
), found as (
  select f.*,(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(f.signature)) as body,
    exists(select 1 from pg_proc p where p.oid=to_regprocedure(f.signature)
        and pg_get_userbyid(p.proowner)='postgres' and p.prosecdef=f.definer and not p.proisstrict
        and p.provolatile=case f.signature when 'internal.posting_route_mode(text)' then 's' else 'v' end
        and p.proconfig=array['search_path=pg_catalog'])
      and not exists(select 1 from (values('anon'),('authenticated'),('service_role')) r(role)
        where has_function_privilege(r.role,to_regprocedure(f.signature),'execute')
          <> (f.members and r.role='authenticated')
          or has_function_privilege(r.role,to_regprocedure(f.signature),'execute with grant option')) as settings_ok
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
    bool_and(f.body is not null and (f.body=f.reviewed or f.body is not distinct from f.applied)) as known,
    (select c.closed=2 from checks c) as closed
  from found f
)
select 'summary' as kind,
  'posting route gate: ' || case when s.settings_ok and s.done and s.closed then 'already applied'
      when s.settings_ok and s.waiting and s.closed then 'update not applied' else 'unexpected state' end
    || '; approvals: ' || (select count(*) from private.posting_route_permissions)
    || '; open routes: ' || (select count(*) from private.posting_route_settings x where x.mode<>'off') as detail
from state s
union all
select 'problem',f.signature||' is neither the reviewed body nor the update''s (md5 '||coalesce(f.body,'missing')
    ||'); do not apply the update'
  from found f where f.body is null or (f.body<>f.reviewed and f.body is distinct from f.applied)
union all
select 'problem','the settings or grants of '||f.signature||' were changed; do not apply the update'
  from found f where f.body is not null and not f.settings_ok
union all
select 'problem','only part of the update is present; do not apply the update'
  from state s where s.known and not s.waiting and not s.done
union all
select 'problem','a later update replaced a check that allows only off; do not apply the update'
  from state s where not s.closed;
