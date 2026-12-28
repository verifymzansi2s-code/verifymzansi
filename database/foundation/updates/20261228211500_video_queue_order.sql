-- Video queue: held videos first, longest waiting first (28 December 2026).
--
-- - internal.claim_video_copy_jobs (full body): the next video is a held one
--   (its post cannot be approved until the video is converted), then any other;
--   within each group the one uploaded first. Until now the newest video went
--   first, so while videos kept arriving an earlier one could wait for ever.
-- - internal.record_video_copies (full body): a video given back because the
--   copier could not run it ('busy') waits 5 minutes before its next try. Until
--   now it was free at once and only the Worker's 5-minute schedule spaced the
--   tries. The Worker of this change runs every minute; without the wait an
--   outage would use up the 12 returns in 12 minutes instead of an hour, and
--   the video at the head of the queue would be tried again before the others.
--
-- Expand only: two replaced bodies; no table, index, command, argument, result,
-- owner or grant changes. No record changes. Every other rule is as it was: one
-- live claim at a time, 3 tries (30 minutes, then 2 hours apart), 12 returns,
-- nothing claimed that is withheld, moving or in no post.
-- ORDER: apply first, then merge. The Worker in use works with it unchanged.
-- It refuses with 55000 unless both functions have their reviewed bodies (or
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
    ('internal.claim_video_copy_jobs(integer)',array['1af9ab3c4d7b1b67405373d9a9ad5804','c6c547ed1312e501f30d3c7f7e22caea']),
    ('internal.record_video_copies(uuid,uuid,boolean,boolean,text)',array['a4c2edfb32fb5a44157add899a271503','61031eda2c3f780cc5b8c7337294bfd5'])
  ) as expected(signature,allowed) loop
    body:=(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(item.signature));
    if body is null or not body=any(item.allowed) then
      raise exception 'video queue order precondition: % is not a reviewed body (%)',item.signature,coalesce(body,'absent')
        using errcode='55000';
    end if;
  end loop;
end$$;

CREATE OR REPLACE FUNCTION internal.claim_video_copy_jobs(p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare rows jsonb := '[]'::jsonb; obj private.media_objects; token uuid;
begin
  if p_limit is null or p_limit not between 1 and 4 then
    raise exception 'limit 1 to 4' using errcode = '22023';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('internal.claim_video_copy_jobs'));
  if exists (select 1 from private.media_objects m
      where m.copy_token is not null and m.copy_lease_until > statement_timestamp()) then
    return rows;
  end if;
  for obj in
    select m.* from private.media_objects m
    where m.kind = 'video' and m.state = 'ready' and m.copied_at is null and m.copy_attempt < 3
      and m.withheld_at is null and m.withheld_move_until is null
      and coalesce(m.copy_lease_until, '-infinity'::timestamptz) <= statement_timestamp()
      and exists (select 1 from private.post_media pm where pm.object_id = m.id)
    -- Held videos first (their post waits for the converted file), and within
    -- each group the longest waiting first, so no video is passed over for ever.
    order by internal.video_is_held(m) desc, m.created_at, m.id limit p_limit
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

commit;
