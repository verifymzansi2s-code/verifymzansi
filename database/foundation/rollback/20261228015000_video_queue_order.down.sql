-- Reviewed rollback for updates/20261228015000_video_queue_order.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so; prefer a forward fix. It puts back the four earlier
-- bodies (newest video first, no wait after a 'busy' answer, one hour before a
-- video counts as waiting) and drops the two new commands, the triggers, the index
-- and the three columns (queue bookkeeping only). A video being copied keeps its
-- claim and is recorded as usual. First put the video copies Worker back on its 5-minute schedule: with a run every minute and no
-- wait, an outage uses up a video's 12 returns in 12 minutes. No record changes;
-- a wait already set (at most 5 minutes) simply ends.
-- It refuses (55000) unless its functions have the update's bodies.
begin;
set local lock_timeout='5s';

do $$
declare item record; body text;
begin
  for item in select * from (values
    ('internal.claim_video_copy_jobs(integer)',array['9e0af87f9e5db99ee01f6c5912fdf925']),
    ('internal.record_video_copies(uuid,uuid,boolean,boolean,text)',array['c13d3bb0a024e2cc45dedfe0da9a16d4']),
    ('internal.video_copies_health()',array['3ccc90c97e73605d2db3dbd79c4a9231']),
    ('internal.requeue_video_copies()',array['08d0b56d18e50e92af972b9b5140979d']),
    ('internal.video_copies_queue()',array['e114320bca1a13e2a27312bbdb3fe811']),
    ('internal.requeue_video_copy(uuid)',array['618ceec836ff6a5f72688e35a21cff05'])
  ) as expected(signature,allowed) loop
    body:=(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(item.signature));
    if body is null or not body=any(item.allowed) then
      raise exception 'video queue order rollback precondition: % is not the update''s body (%)',item.signature,coalesce(body,'absent')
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
    order by m.created_at desc limit p_limit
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
      copy_lease_until = case when later or copy_attempt >= 3 then null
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
      and m.created_at < statement_timestamp() - interval '1 hour'),
    'gave_up', count(*) filter (where m.copy_attempt >= 3
      and coalesce(m.copy_lease_until, '-infinity'::timestamptz) <= statement_timestamp()))
  from private.media_objects m
  where m.kind = 'video' and m.state = 'ready' and m.copied_at is null and m.withheld_at is null
    and exists (select 1 from private.post_media pm where pm.object_id = m.id)
$function$;
alter function internal.video_copies_health() owner to postgres;
revoke all on function internal.video_copies_health() from public;
grant execute on function internal.video_copies_health() to service_role;

CREATE OR REPLACE FUNCTION internal.requeue_video_copies()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare gave_up integer; converted integer;
begin
  update private.media_objects m set copy_attempt = 0, copy_given_back = 0, copy_token = null,
      copy_lease_until = null
    where m.kind = 'video' and m.state = 'ready' and m.copied_at is null and m.copy_attempt >= 3
      and coalesce(m.copy_lease_until, '-infinity'::timestamptz) <= statement_timestamp();
  get diagnostics gave_up = row_count;
  update private.media_objects m set copied_at = null,
      copy_attempt = 0, copy_given_back = 0, copy_token = null, copy_lease_until = null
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

drop function api.requeue_video_copy(uuid);
drop function internal.requeue_video_copy(uuid);
drop function api.video_copies_queue();
drop function internal.video_copies_queue();
drop trigger post_media_video_wait on private.post_media;
drop trigger media_object_video_restored on private.media_objects;
drop function internal.video_copy_wait_starts();
drop index private.media_objects_copy_claimed_idx;
alter table private.media_objects drop column copy_waiting_since, drop column copy_claimed_at,
  drop column copy_held_run;

commit;
