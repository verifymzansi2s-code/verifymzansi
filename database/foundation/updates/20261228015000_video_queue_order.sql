-- Video queue: held videos first, longest waiting first (28 December 2026).
--
-- - internal.claim_video_copy_jobs (full body): the next video is a held one
--   (its post cannot be approved until the video is converted), then any other;
--   within each group the one waiting longest. Until now the newest video went
--   first, so while videos kept arriving an earlier one could wait for ever.
--   Held videos cannot hold the others back for ever either: while another
--   video has waited an hour, it gets the turn after three held ones in a row.
--   Turns are counted when a video is taken, not when it is finished, so held
--   videos that keep failing use up their turns too.
-- - Waiting starts when a video joins a post (or is queued again, or its post is
--   restored), not when its file was uploaded: private.media_objects gets
--   copy_waiting_since, set by two triggers, and copy_claimed_at and
--   copy_held_run for the turns. Videos already there have no value and count
--   from their upload; no record changes.
-- - internal.record_video_copies (full body): a video given back because the
--   copier could not run it ('busy') waits 5 minutes before its next try. Until
--   now it was free at once and only the Worker's 5-minute schedule spaced the
--   tries. The Worker of this change runs every minute; without the wait an
--   outage would use up the 12 returns in 12 minutes instead of an hour, and
--   the video at the head of the queue would be tried again before the others.
--   An answer that comes after its 30 minutes changes nothing any more.
--   A video that gives up keeps the moment it did (copy_lease_until).
-- - internal.video_copies_health (full body): a held video counts as waiting
--   after 15 minutes (its post waits for it), any other after an hour as before;
--   one being copied at that moment does not count.
-- - api.video_copies_queue() (new, service role): how many videos wait, are
--   being copied, wait for another try, or gave up (ever and in the last day).
-- - api.requeue_video_copy(uuid) (new, service role): fresh tries for one named
--   video that gave up and is still in a post. api.requeue_video_copies (full
--   body), which takes every such video at once, stays; both start the wait anew.
--
-- Expand only: four replaced bodies, three columns, one index, two triggers and
-- two commands added; no argument, result, owner or grant of an existing command
-- changes. The columns and the index block media writes for a moment. Every
-- other rule is as it was: one live claim at a time, 3 tries (30 minutes, then 2
-- hours apart), 12 returns, nothing claimed that is withheld, moving or in no post.
-- ORDER: apply first, then merge. The Worker in use works with it unchanged.
-- It refuses with 55000 unless the four functions have their reviewed bodies (or
-- this update's).
-- Read-only preflight: ../preflight/20261228015000_video_queue_order.check.sql.
-- Rollback: ../rollback/20261228015000_video_queue_order.down.sql.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare item record; body text;
begin
  for item in select * from (values
    ('internal.claim_video_copy_jobs(integer)',array['1af9ab3c4d7b1b67405373d9a9ad5804','9e0af87f9e5db99ee01f6c5912fdf925']),
    ('internal.record_video_copies(uuid,uuid,boolean,boolean,text)',array['a4c2edfb32fb5a44157add899a271503','c13d3bb0a024e2cc45dedfe0da9a16d4']),
    ('internal.video_copies_health()',array['ba875bdfcffae8bf4863ab2af48a1bd0','3ccc90c97e73605d2db3dbd79c4a9231']),
    ('internal.requeue_video_copies()',array['62c628244ce29562d37969fe18026185','08d0b56d18e50e92af972b9b5140979d'])
  ) as expected(signature,allowed) loop
    body:=(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(item.signature));
    if body is null or not body=any(item.allowed) then
      raise exception 'video queue order precondition: % is not a reviewed body (%)',item.signature,coalesce(body,'absent')
        using errcode='55000';
    end if;
  end loop;
  body:=(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure('internal.requeue_video_copy(uuid)'));
  if body is not null and body<>'618ceec836ff6a5f72688e35a21cff05' then
    raise exception 'video queue order precondition: internal.requeue_video_copy(uuid) has another body (%)',body using errcode='55000';
  end if;
end$$;

-- Since when the copies job may take the video (absent: since its upload), when
-- it last took it, and how many held videos in a row it had then taken.
alter table private.media_objects
  add column if not exists copy_waiting_since timestamptz,
  add column if not exists copy_claimed_at timestamptz,
  add column if not exists copy_held_run integer not null default 0;
create index if not exists media_objects_copy_claimed_idx on private.media_objects (copy_claimed_at desc)
  where kind = 'video' and copy_claimed_at is not null;

CREATE OR REPLACE FUNCTION internal.video_copy_wait_starts()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if tg_table_name = 'post_media' then
    -- The first post it joins; saving that post again keeps its place.
    update private.media_objects set copy_waiting_since = statement_timestamp()
      where id = new.object_id and kind = 'video' and copied_at is null and copy_waiting_since is null;
  else
    new.copy_waiting_since := statement_timestamp();
  end if;
  return new;
end;
$function$;
alter function internal.video_copy_wait_starts() owner to postgres;
revoke all on function internal.video_copy_wait_starts() from public;
create or replace trigger post_media_video_wait after insert or update of object_id on private.post_media
  for each row when (new.purpose = 'video') execute function internal.video_copy_wait_starts();
create or replace trigger media_object_video_restored before update of withheld_at, withheld_move_until on private.media_objects
  for each row when (new.kind = 'video' and new.copied_at is null
    and new.withheld_at is null and new.withheld_move_until is null
    and (old.withheld_at is not null or old.withheld_move_until is not null))
  execute function internal.video_copy_wait_starts();

CREATE OR REPLACE FUNCTION internal.claim_video_copy_jobs(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare rows jsonb := '[]'::jsonb; obj private.media_objects; token uuid; held_run integer; others_turn boolean;
begin
  if p_limit is null or p_limit not between 1 and 4 then
    raise exception 'limit 1 to 4' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('internal.claim_video_copy_jobs'));
  if exists (select 1 from private.media_objects m
      where m.copy_token is not null and m.copy_lease_until > statement_timestamp()) then
    return rows;
  end if;
  -- Held videos go first, but not for ever: once another video has waited an
  -- hour and the last three taken were all held ones, the turn is its. Counted
  -- when taken, so held videos that fail or are given back use their turns too.
  held_run := coalesce((select m.copy_held_run from private.media_objects m
    where m.kind = 'video' and m.copy_claimed_at is not null
    order by m.copy_claimed_at desc limit 1), 0);
  others_turn := held_run >= 3 and exists (select 1 from private.media_objects m
    where m.kind = 'video' and m.state = 'ready' and m.copied_at is null and m.copy_attempt < 3
      and m.withheld_at is null and m.withheld_move_until is null
      and coalesce(m.copy_lease_until, '-infinity'::timestamptz) <= statement_timestamp()
      and exists (select 1 from private.post_media pm where pm.object_id = m.id)
      and coalesce(m.copy_waiting_since, m.created_at) < statement_timestamp() - interval '1 hour'
      and not internal.video_is_held(m));
  for obj in
    select m.* from private.media_objects m
    where m.kind = 'video' and m.state = 'ready' and m.copied_at is null and m.copy_attempt < 3
      and m.withheld_at is null and m.withheld_move_until is null
      and coalesce(m.copy_lease_until, '-infinity'::timestamptz) <= statement_timestamp()
      and exists (select 1 from private.post_media pm where pm.object_id = m.id)
    -- Held videos first (their post waits for the converted file), and within
    -- each group the longest waiting first, so no video is passed over for ever.
    order by internal.video_is_held(m) <> others_turn desc,
      coalesce(m.copy_waiting_since, m.created_at), m.id limit p_limit
    for update skip locked
  loop
    token := pg_catalog.gen_random_uuid();
    held_run := case when internal.video_is_held(obj) then held_run + 1 else 0 end;
    update private.media_objects set copy_token = token, copy_attempt = copy_attempt + 1,
        copy_claimed_at = clock_timestamp(), copy_held_run = held_run,
        copy_lease_until = statement_timestamp() + interval '30 minutes'
      where id = obj.id;
    rows := rows || jsonb_build_array(jsonb_build_object('object_id', obj.id,
      'object_key', obj.object_key, 'claim_token', token, 'size_bytes', obj.size_bytes,
      'convert', coalesce(jsonb_typeof(obj.video_facts->'problem') = 'string', false)));
  end loop;
  return rows;
end;
$function$;
alter function internal.claim_video_copy_jobs(integer) owner to postgres;
revoke all on function internal.claim_video_copy_jobs(integer) from public;
grant execute on function internal.claim_video_copy_jobs(integer) to service_role;

CREATE OR REPLACE FUNCTION internal.record_video_copies(p_object_id uuid, p_claim_token uuid, p_light boolean, p_converted boolean, p_outcome text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare obj private.media_objects; later boolean;
begin
  if p_object_id is null or p_claim_token is null or p_light is null or p_converted is null
      or p_outcome is null or p_outcome not in ('done', 'busy', 'failed')
      or (p_outcome <> 'done' and (p_light or p_converted)) then
    raise exception 'copy result required' using errcode = '22023';
  end if;
  select m.* into obj from private.media_objects m where m.id = p_object_id for update;
  if not found or obj.kind <> 'video' or obj.copy_token is distinct from p_claim_token then
    raise exception 'copy claim not found' using errcode = 'PT409';
  end if;
  if obj.state <> 'ready' then
    update private.media_objects set copy_token = null, copy_lease_until = null where id = obj.id;
    return jsonb_build_object('status', 'removed', 'object_key', obj.object_key);
  end if;
  -- Too late: the claim is over, so a takedown or another try may have begun.
  if coalesce(obj.copy_lease_until, '-infinity'::timestamptz) <= statement_timestamp() then
    raise exception 'copy claim not found' using errcode = 'PT409';
  end if;
  if p_outcome = 'done' then
    update private.media_objects set
        light_key = case when p_light then obj.object_key || '.light.mp4' end,
        converted_key = case when p_converted then obj.object_key || '.hd.mp4' end,
        copied_at = statement_timestamp(), copy_token = null, copy_lease_until = null
      where id = obj.id;
    return jsonb_build_object('status', 'recorded', 'object_key', obj.object_key);
  end if;
  later := p_outcome = 'busy' and obj.copy_given_back < 12;
  update private.media_objects set copy_token = null,
      -- Try later: 5 minutes, so other videos get their turn and an outage of
      -- the copier uses up the 12 returns in an hour, however often it runs.
      copy_lease_until = case when later then statement_timestamp() + interval '5 minutes'
        when copy_attempt >= 3 then statement_timestamp()
        else statement_timestamp() + case when copy_attempt >= 2 then interval '2 hours'
          else interval '30 minutes' end end,
      copy_attempt = case when later then greatest(copy_attempt - 1, 0) else copy_attempt end,
      copy_given_back = copy_given_back + case when later then 1 else 0 end
    where id = obj.id;
  return jsonb_build_object('object_key', obj.object_key, 'status',
    case when later then 'released' when obj.copy_attempt >= 3 then 'gave_up' else 'failed' end);
end;
$function$;
alter function internal.record_video_copies(uuid,uuid,boolean,boolean,text) owner to postgres;
revoke all on function internal.record_video_copies(uuid,uuid,boolean,boolean,text) from public;
grant execute on function internal.record_video_copies(uuid,uuid,boolean,boolean,text) to service_role;

CREATE OR REPLACE FUNCTION internal.video_copies_health()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  select jsonb_build_object(
    'waiting', count(*) filter (where m.copy_attempt < 3
      and (m.copy_token is null or m.copy_lease_until <= statement_timestamp())
      and coalesce(m.copy_waiting_since, m.created_at) < statement_timestamp()
        - case when internal.video_is_held(m) then interval '15 minutes' else interval '1 hour' end),
    'gave_up', count(*) filter (where m.copy_attempt >= 3
      and coalesce(m.copy_lease_until, '-infinity'::timestamptz) <= statement_timestamp()))
  from private.media_objects m
  where m.kind = 'video' and m.state = 'ready' and m.copied_at is null and m.withheld_at is null
    and exists (select 1 from private.post_media pm where pm.object_id = m.id)
$function$;
alter function internal.video_copies_health() owner to postgres;
revoke all on function internal.video_copies_health() from public;
grant execute on function internal.video_copies_health() to service_role;

CREATE OR REPLACE FUNCTION internal.video_copies_queue()
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
  -- Each posted video without copies is in exactly one state; 'late' (too long
  -- without copies) and 'exhausted_today' are counted besides it.
  select jsonb_build_object(
    'late', internal.video_copies_health()->'waiting',
    'waiting', count(*) filter (where v.state = 'waiting'),
    'active', count(*) filter (where v.state = 'active'),
    'delayed', count(*) filter (where v.state = 'delayed'),
    'failed', count(*) filter (where v.state = 'failed'),
    'exhausted', count(*) filter (where v.state = 'exhausted'),
    'exhausted_today', count(*) filter (where v.state = 'exhausted'
      and v.copy_lease_until > statement_timestamp() - interval '1 day'),
    'oldest_waiting_minutes', coalesce(floor(extract(epoch from statement_timestamp()
      - min(v.since) filter (where v.state <> 'exhausted')) / 60), 0))
  from (select m.copy_lease_until, coalesce(m.copy_waiting_since, m.created_at) as since,
      case when m.copy_token is not null and m.copy_lease_until > statement_timestamp() then 'active'
        when m.copy_attempt >= 3 then 'exhausted'
        when m.copy_lease_until > statement_timestamp()
          then case when m.copy_attempt = 0 then 'delayed' else 'failed' end
        else 'waiting' end as state
    from private.media_objects m
    where m.kind = 'video' and m.state = 'ready' and m.copied_at is null and m.withheld_at is null
      and exists (select 1 from private.post_media pm where pm.object_id = m.id)) v
$function$;
alter function internal.video_copies_queue() owner to postgres;
revoke all on function internal.video_copies_queue() from public;
grant execute on function internal.video_copies_queue() to service_role;

CREATE OR REPLACE FUNCTION api.video_copies_queue()
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.video_copies_queue()
$function$;
alter function api.video_copies_queue() owner to postgres;
revoke all on function api.video_copies_queue() from public;
grant execute on function api.video_copies_queue() to service_role;

CREATE OR REPLACE FUNCTION internal.requeue_video_copies()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare gave_up integer; converted integer;
begin
  update private.media_objects m set copy_attempt = 0, copy_given_back = 0, copy_token = null,
      copy_lease_until = null, copy_waiting_since = statement_timestamp()
    where m.kind = 'video' and m.state = 'ready' and m.copied_at is null and m.copy_attempt >= 3
      and coalesce(m.copy_lease_until, '-infinity'::timestamptz) <= statement_timestamp();
  get diagnostics gave_up = row_count;
  update private.media_objects m set copied_at = null,
      copy_attempt = 0, copy_given_back = 0, copy_token = null, copy_lease_until = null,
      copy_waiting_since = statement_timestamp()
    where m.kind = 'video' and m.state = 'ready' and m.converted_key is not null
      and m.copied_at is not null
      and coalesce(m.copy_lease_until, '-infinity'::timestamptz) <= statement_timestamp();
  get diagnostics converted = row_count;
  return jsonb_build_object('gave_up', gave_up, 'converted_before', converted);
end;
$function$;
alter function internal.requeue_video_copies() owner to postgres;
revoke all on function internal.requeue_video_copies() from public;
grant execute on function internal.requeue_video_copies() to service_role;

CREATE OR REPLACE FUNCTION internal.requeue_video_copy(p_object_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if p_object_id is null then raise exception 'video required' using errcode = '22023'; end if;
  -- Only a video that gave up and that the job may still take. Anything else is
  -- left as it is, so running this twice changes nothing more.
  update private.media_objects m set copy_attempt = 0, copy_given_back = 0, copy_token = null,
      copy_lease_until = null, copy_waiting_since = statement_timestamp()
    where m.id = p_object_id and m.kind = 'video' and m.state = 'ready' and m.copied_at is null
      and m.copy_attempt >= 3 and m.withheld_at is null and m.withheld_move_until is null
      and coalesce(m.copy_lease_until, '-infinity'::timestamptz) <= statement_timestamp()
      and exists (select 1 from private.post_media pm where pm.object_id = m.id);
  return jsonb_build_object('requeued', found);
end;
$function$;
alter function internal.requeue_video_copy(uuid) owner to postgres;
revoke all on function internal.requeue_video_copy(uuid) from public;
grant execute on function internal.requeue_video_copy(uuid) to service_role;

CREATE OR REPLACE FUNCTION api.requeue_video_copy(p_object_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.requeue_video_copy(p_object_id)
$function$;
alter function api.requeue_video_copy(uuid) owner to postgres;
revoke all on function api.requeue_video_copy(uuid) from public;
grant execute on function api.requeue_video_copy(uuid) to service_role;

commit;
