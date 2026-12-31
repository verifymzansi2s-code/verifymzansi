-- Read-only preflight for updates/20261228021000_public_browse_and_showroom_scaling.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "public browse and showroom scaling: update
-- not applied". After the update it reads "public browse and showroom scaling:
-- already applied".
do $$begin
  set transaction read only;
end$$;
with parts as (
  select v.part, v.reviewed, v.updated,
    case v.kind
      when 'fn' then (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p where p.oid = to_regprocedure(v.part))
      when 'view' then (select md5(replace(pg_get_viewdef(to_regclass(v.part), true), E'\r\n', E'\n')))
      when 'con' then (select md5(pg_get_constraintdef(c.oid)) from pg_constraint c where c.conrelid = to_regclass(split_part(v.part, ':', 1)) and c.conname = split_part(v.part, ':', 2))
      else (select md5(pg_get_indexdef(to_regclass(v.part))))
    end as body
  from (values
    ('fn', 'internal.search_text_candidates(text[],text)', null::text, 'f3f62ee83c56c4ddcb7b68bdb9df80d7'),
    ('view', 'private.current_account_access', '9a1f4dc3790898dba79a3074d97e4ee7', '9a1f4dc3790898dba79a3074d97e4ee7'),
    ('view', 'private.public_eligible_posts', '921182c5875ae0f33536c11e2b85c8a2', '921182c5875ae0f33536c11e2b85c8a2'),
    ('view', 'private.browse_eligible_posts', null::text, '9fca084596eb68ae34deed1651b38a70'),
    ('fn', 'internal.search_posts(jsonb)', '189e27da5609c606b7b6c0eb9d968cbe', '8ffc70941dc8b7e074b2fe59cf7e2282'),
    ('fn', 'internal.showroom_feed(jsonb)', '090e1efb3c3551c0e7a3a0552e7dfc0e', '9fe522f6b63f4c2b71053b0423649fd9'),
    ('con', 'private.payments:payments_id_owner_key', null::text, 'b482aed14d3e230244142abc600aa314'),
    ('con', 'private.entitlements:entitlements_payment_owner_fkey', null::text, '2779ab1ff04fd6bc14f5f206cb188b1b'),
    ('idx', 'private.payments_not_complete_id_idx', null::text, 'e9f8b27f44e87db9d0532b7d5dbaa795'),
    ('idx', 'private.entitlements_payment_owner_idx', null::text, '3a305c1620f8715129f3214af6cca126'),
    ('idx', 'private.media_objects_ready_video_idx', null::text, 'a21ad7e9f6b28f0b9ab2e9fbef934843'),
    ('idx', 'private.posts_live_non_event_elig_idx', null::text, '1c752a2ff3783cfcaacea66e93e921eb'),
    ('idx', 'private.post_media_purpose_position_post_idx', null::text, '6eb2d86b428d77789fb3c72959dc2a81')
  ) v(kind, part, reviewed, updated)
),
state as (
  select
    count(*) filter (where body is not distinct from reviewed) as reviewed,
    count(*) filter (where body = updated) as updated,
    count(*) as total
  from parts
),
problems as (
  select 'problem' as kind, part || ' is neither the reviewed definition nor the update''s (md5 '
      || coalesce(body, 'missing') || '); do not apply the update' as detail
    from parts where body is distinct from reviewed and body is distinct from updated
  union all
  select 'problem', 'only part of the update is present'
    from state
    where not exists (select 1 from parts where body is distinct from reviewed and body is distinct from updated)
      and reviewed <> total and updated <> total
  union all
  -- The update's foreign key needs every paid grant to belong to its payment's account.
  select 'problem', count(*) || ' paid grant(s) belong to another account than their payment; do not apply the update'
    from private.entitlements e join private.payments p on p.id = e.payment_id
    where e.owner_id is not null and p.owner_id is distinct from e.owner_id
    having count(*) > 0
)
select 'summary' as kind,
  'public browse and showroom scaling: '
    || case when s.updated = s.total then 'already applied'
         when s.reviewed = s.total then 'update not applied'
         else 'unexpected state' end
    || '; eligible live posts: ' || (select count(*) from private.public_eligible_posts)
    as detail
from state s
union all
select kind, detail from problems;
