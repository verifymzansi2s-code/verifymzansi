-- Read-only preflight for updates/20261228020000_owner_reads_set_based_slots.sql.
--
-- Run this file unchanged in the Supabase SQL editor before applying the
-- update, and again after it. It changes nothing: the first statement makes
-- the transaction read only, so Postgres refuses any write. The result has one
-- "summary" row, then one row per problem. Apply the update only when the
-- summary is the only row and reads "owner reads set-based slots: update not
-- applied". After the update it reads "owner reads set-based slots: already
-- applied".
do $$begin
  set transaction read only;
end$$;
with bodies as (
  select v.sig, v.reviewed, v.updated,
    (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p where p.oid = to_regprocedure(v.sig)) as body
  from (values
    ('internal.owner_posts_shown_until(uuid,uuid[])', null::text, 'd8959b84f9eb83edfa65a6a06de4d1c9'),
    ('internal.restored_owner_dashboard()', '4cb73c7807cd77515c61c0f6035c58f1', '600a83a6c29b31068545622035460b05'),
    ('internal.list_my_frontend_posts_v2(text,text,integer,integer)', '548b7a481eaf20053bb99520b383e170', '2d6560b0aeb49cbfafe8cc7d0a15579f'),
    ('internal.list_my_frontend_posts(text,text,integer,integer)', '988ffa338d5738cc8ed5f416cf0f4713', '8a01f8cc1363fb84cf26870f72bf8bfa'),
    ('internal.frontend_owner_post(uuid,uuid)', 'e30bfe43996087f4ad9fdd0c046db212', '6c3481533d6a4de76be8cf968e7b34d7'),
    ('internal.frontend_owner_post_v2(uuid,uuid)', '86c907f155298df57bc14d63f77f6d83', 'e3f9c5e73460719fcf23e3b2d216a459')
  ) v(sig, reviewed, updated)
),
state as (
  select
    count(*) filter (where body is not distinct from reviewed) as reviewed,
    count(*) filter (where body = updated) as updated,
    count(*) as total
  from bodies
)
select 'summary' as kind,
  'owner reads set-based slots: '
    || case when s.updated = s.total then 'already applied'
         when s.reviewed = s.total then 'update not applied'
         else 'unexpected state' end
    || '; live posts: ' || (select count(*) from private.posts where status = 'live')
    as detail
from state s
union all
select 'problem', sig || ' is neither the reviewed body nor the update''s (md5 '
    || coalesce(body, 'missing') || '); do not apply the update'
  from bodies where body is distinct from reviewed and body is distinct from updated;
