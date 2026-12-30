-- Read-only preflight for updates/20261229030000_privacy_export_and_lookup_retention.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "privacy export and lookup retention: update not
-- applied; ...". After the update it reads "...: already applied; ...". The
-- count is the staff account searches the next sweeps will delete.
do $$begin
  set transaction read only;
end$$;
with bodies as (
  select v.sig,v.reviewed,v.updated,
    (select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(v.sig)) as body
  from (values
    ('internal.frontend_privacy_export_data(uuid)','62832fe512f55752bcf3528f0ca06f88','d4de40977f9756e0befdd066e42b448a'),
    ('internal.retention_staff_records(integer)','6e425b22b04938c1e1da5e37f3bda361','496ec58ab0c97bea017cbbf66a583575')
  ) v(sig,reviewed,updated)
),
state as (
  select count(*) filter (where body=reviewed) as reviewed,count(*) filter (where body=updated) as updated,count(*) as total
  from bodies
)
select 'summary' as kind,
  'privacy export and lookup retention: '
    ||case when s.updated=s.total then 'already applied' when s.reviewed=s.total then 'update not applied' else 'unexpected state' end
    ||'; searches older than 2 years: '
    ||(select count(*) from private.staff_account_lookups where looked_up_at<now()-interval '2 years') as detail
from state s
union all
select 'problem',sig||' is not the reviewed body or the update''s (md5 '||coalesce(body,'missing')||'); do not apply the update'
  from bodies where body is distinct from reviewed and body is distinct from updated;
