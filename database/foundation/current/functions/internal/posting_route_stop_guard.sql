-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_stop_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if tg_op='DELETE' then
    if current_setting('vm.retention',true)='on' then return old; end if;
    raise exception 'a stop is kept' using errcode='23514'; end if;
  -- Only its restoring is recorded, once.
  if old.restored_at is not null or (to_jsonb(new)-array['restore_proposed_by','restore_proposed_at','restore_reason','restored_by','restored_at'])
      is distinct from (to_jsonb(old)-array['restore_proposed_by','restore_proposed_at','restore_reason','restored_by','restored_at'])
    or (new.restored_at is not null and (new.restore_proposed_by,new.restore_proposed_at,new.restore_reason)
      is distinct from (old.restore_proposed_by,old.restore_proposed_at,old.restore_reason)) then
    raise exception 'a stop is not changed' using errcode='23514'; end if;
  return new;
end;
$function$;
alter function internal.posting_route_stop_guard() owner to postgres;
revoke all on function internal.posting_route_stop_guard() from public;
