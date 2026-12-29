-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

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
