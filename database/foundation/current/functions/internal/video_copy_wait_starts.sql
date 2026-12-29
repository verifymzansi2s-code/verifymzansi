-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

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
