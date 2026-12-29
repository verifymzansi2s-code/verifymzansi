-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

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
