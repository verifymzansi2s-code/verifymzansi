-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_phone_change_open(p_owner uuid)
 RETURNS uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  return (select r.id from private.posting_route_permissions r join lateral (select e.event,e.created_at from private.posting_route_permission_events e
      where e.permission_id=r.id and e.event in('phone_opened','phone_changed') order by e.created_at desc,e.id desc limit 1) last on true
    where r.owner_id=p_owner and r.ended_at is null and r.stopped_at is null and r.expires_at>clock_timestamp()
      and not internal.posting_route_held(r.id) and last.event='phone_opened'
      and not internal.posting_route_details_held(p_owner)
      and last.created_at>clock_timestamp()-interval '24 hours');
end;
$function$;
alter function internal.posting_route_phone_change_open(uuid) owner to postgres;
revoke all on function internal.posting_route_phone_change_open(uuid) from public;
