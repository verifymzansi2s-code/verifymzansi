-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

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
