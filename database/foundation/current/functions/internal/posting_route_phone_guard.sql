-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_phone_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  -- One order with a ban and a release of the same number: the command read the
  -- blocks before this lock.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone-release:'||new.phone,2702));
  if internal.posting_route_blocked('phone',new.phone) then
    raise exception 'phone number unavailable' using errcode='PT409',detail='phone_banned'; end if;
  return new;
end;
$function$;
alter function internal.posting_route_phone_guard() owner to postgres;
revoke all on function internal.posting_route_phone_guard() from public;
