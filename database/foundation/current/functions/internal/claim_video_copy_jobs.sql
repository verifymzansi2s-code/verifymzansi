-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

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
