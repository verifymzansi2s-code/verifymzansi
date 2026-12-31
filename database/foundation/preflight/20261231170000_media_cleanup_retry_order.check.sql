-- Read-only preflight for updates/20261231170000_media_cleanup_retry_order.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. Apply the update
-- only when the summary is the only row and reads "media cleanup retry order:
-- update not applied". After the update it reads "media cleanup retry order:
-- already applied". The counts are for information.
do $$begin
  set transaction read only;
end$$;
with bodies as (
  select e.signature, e.reviewed, e.updated,
    (select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(e.signature)) as body
  from (values
    ('internal.claim_media_cleanup(integer)','dd45ba4c07c79461448f6663a5a16b1b','af3d55b6b5aa55af12cdb9a616232567'),
    ('internal.mark_media_deleted(uuid,uuid)','c34a29cb6652b4242891a07056ed574c','096b9fbfcd4a8d16400ba8a448309228'),
    ('internal.media_object_transition_guard()','b8d3afafd620d3f303ef7054bf70176b','a79ba8a6930e64c1add224a0c85287e1')
  ) as e(signature,reviewed,updated)
), waiting as (
  select count(*) as total, count(*) filter (where m.cleanup_attempt > 1) as tried
  from private.media_objects m where m.state = 'cleanup_required'
)
select 'summary' as kind,
  'media cleanup retry order: '
    || case when (select bool_and(body is not distinct from updated) from bodies) then 'already applied'
         when (select bool_and(body is not distinct from reviewed) from bodies) then 'update not applied'
         else 'unexpected state' end
    || '; removals waiting: ' || w.total || '; tried more than once: ' || w.tried as detail
from waiting w
union all
select 'problem', signature || ' is neither the reviewed body nor the update''s (md5 '
    || coalesce(body, 'missing') || '); do not apply the update'
  from bodies where body is distinct from reviewed and body is distinct from updated;
