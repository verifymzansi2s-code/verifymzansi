-- Video queue: held videos first, longest waiting first (28 December 2026).
--
-- - internal.claim_video_copy_jobs (full body): the next video is a held one
--   (its post cannot be approved until the video is converted), then any other;
--   within each group the one uploaded first. Until now the newest video went
--   first, so while videos kept arriving an earlier one could wait for ever.
--   Held videos that keep arriving cannot hold the others back for ever either:
--   while another video has waited an hour, it gets the turn after three held
--   ones in a row. private.media_objects_copied_idx finds those last three.
-- - internal.record_video_copies (full body): a video given back because the
--   copier could not run it ('busy') waits 5 minutes before its next try. Until
--   now it was free at once and only the Worker's 5-minute schedule spaced the
--   tries. The Worker of this change runs every minute; without the wait an
--   outage would use up the 12 returns in 12 minutes instead of an hour, and
--   the video at the head of the queue would be tried again before the others.
-- - internal.video_copies_health (full body): a held video counts as waiting
--   after 15 minutes (its post waits for it), any other after an hour as before.
-- - api.requeue_video_copy(uuid) (new, service role): fresh tries for one named
--   video that gave up and is still in a post. api.requeue_video_copies, which
--   takes every such video at once, stays.
--
-- Expand only: three replaced bodies, one index and one command added; no table,
-- argument, result, owner or grant of an existing command changes. Building the
-- index blocks media writes for a moment. No record changes. Every other rule is as it was: one
-- live claim at a time, 3 tries (30 minutes, then 2 hours apart), 12 returns,
-- nothing claimed that is withheld, moving or in no post.
-- ORDER: apply first, then merge. The Worker in use works with it unchanged.
-- It refuses with 55000 unless the three functions have their reviewed bodies (or
-- this update's).
-- Read-only preflight: ../preflight/20261228211500_video_queue_order.check.sql.
-- Rollback: ../rollback/20261228211500_video_queue_order.down.sql.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare item record; body text;
begin
  for item in select * from (values
    ('internal.claim_video_copy_jobs(integer)',array['1af9ab3c4d7b1b67405373d9a9ad5804','e152b95dc44598949e92ac72338bdb22']),
    ('internal.record_video_copies(uuid,uuid,boolean,boolean,text)',array['a4c2edfb32fb5a44157add899a271503','61031eda2c3f780cc5b8c7337294bfd5']),
    ('internal.video_copies_health()',array['ba875bdfcffae8bf4863ab2af48a1bd0','23e02d7da253f52c594a93a315a00781'])
  ) as expected(signature,allowed) loop
    body:=(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(item.signature));
    if body is null or not body=any(item.allowed) then
      raise exception 'video queue order precondition: % is not a reviewed body (%)',item.signature,coalesce(body,'absent')
        using errcode='55000';
    end if;
  end loop;
  body:=(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure('internal.requeue_video_copy(uuid)'));
  if body is not null and body<>'8fd1eacca117e3fd240c269dc764a652' then
    raise exception 'video queue order precondition: internal.requeue_video_copy(uuid) has another body (%)',body using errcode='55000';
  end if;
end$$;

create index if not exists media_objects_copied_idx on private.media_objects (copied_at desc)
  where kind = 'video' and copied_at is not null;

CREATE OR REPLACE FUNCTION internal.claim_video_copy_jobs(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare rows jsonb := '[]'::jsonb; obj private.media_objects; token uuid; others_turn boolean;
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
  -- hour and the last three made were all held ones, the turn is its.
  others_turn := exists (select 1 from private.media_objects m
    where m.kind = 'video' and m.state = 'ready' and m.copied_at is null and m.copy_attempt < 3
      and m.withheld_at is null and m.withheld_move_until is null
      and coalesce(m.copy_lease_until, '-infinity'::timestamptz) <= statement_timestamp()
      and exists (select 1 from private.post_media pm where pm.object_id = m.id)
      and m.created_at < statement_timestamp() - interval '1 hour' and not internal.video_is_held(m))
    and (select count(*) = 3 and bool_and(coalesce(last.video_facts @> '{"held": true}'::jsonb, false))
      from (select m.video_facts from private.media_objects m
        where m.kind = 'video' and m.copied_at is not null
        order by m.copied_at desc limit 3) last);
  for obj in
    select m.* from private.media_objects m
    where m.kind = 'video' and m.state = 'ready' and m.copied_at is null and m.copy_attempt < 3
      and m.withheld_at is null and m.withheld_move_until is null
      and coalesce(m.copy_lease_until, '-infinity'::timestamptz) <= statement_timestamp()
      and exists (select 1 from private.post_media pm where pm.object_id = m.id)
    -- Held videos first (their post waits for the converted file), and within
    -- each group the longest waiting first, so no video is passed over for ever.
    order by internal.video_is_held(m) <> others_turn desc, m.created_at, m.id limit p_limit
    for update skip locked
  loop
    token := pg_catalog.gen_random_uuid();
    update private.media_objects set copy_token = token, copy_attempt = copy_attempt + 1,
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
        when copy_attempt >= 3 then null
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
      and m.created_at < statement_timestamp()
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
      copy_lease_until = null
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
