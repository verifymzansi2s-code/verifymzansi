-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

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
