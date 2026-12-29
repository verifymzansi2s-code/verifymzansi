-- Read-only preflight for updates/20261228015000_video_queue_order.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. Apply the update
-- only when the summary is the only row and reads "video queue order: update not
-- applied". After the update it reads "video queue order: already applied". The
-- counts are for information.
do $$begin
  set transaction read only;
end$$;
with bodies as (
  select e.signature, e.reviewed, e.updated,
    (select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(e.signature)) as body
  from (values
    ('internal.claim_video_copy_jobs(integer)','1af9ab3c4d7b1b67405373d9a9ad5804','9e0af87f9e5db99ee01f6c5912fdf925'),
    ('internal.record_video_copies(uuid,uuid,boolean,boolean,text)','a4c2edfb32fb5a44157add899a271503','a0aaea4c1ca795da7a35153823238097'),
    ('internal.video_copies_health()','ba875bdfcffae8bf4863ab2af48a1bd0','3ccc90c97e73605d2db3dbd79c4a9231'),
    ('internal.requeue_video_copies()','62c628244ce29562d37969fe18026185','08d0b56d18e50e92af972b9b5140979d'),
    ('internal.video_copies_queue()',null,'e114320bca1a13e2a27312bbdb3fe811'),
    ('internal.requeue_video_copy(uuid)',null,'618ceec836ff6a5f72688e35a21cff05')
  ) as e(signature,reviewed,updated)
), waiting as (
  select count(*) as total, count(*) filter (where m.video_facts @> '{"held": true}'::jsonb) as held,
    count(*) filter (where m.copy_given_back > 0) as returned
  from private.media_objects m
  where m.kind = 'video' and m.state = 'ready' and m.copied_at is null and m.copy_attempt < 3
    and m.withheld_at is null and exists (select 1 from private.post_media pm where pm.object_id = m.id)
)
select 'summary' as kind,
  'video queue order: '
    || case when (select bool_and(body is not distinct from updated) from bodies) then 'already applied'
         when (select bool_and(body is not distinct from reviewed) from bodies) then 'update not applied'
         else 'unexpected state' end
    || '; videos waiting: ' || w.total || '; held: ' || w.held || '; given back before: ' || w.returned
    as detail
from waiting w
union all
select 'problem', signature || ' is neither the reviewed body nor the update''s (md5 '
    || coalesce(body, 'missing') || '); do not apply the update'
  from bodies where body is distinct from reviewed and body is distinct from updated;
