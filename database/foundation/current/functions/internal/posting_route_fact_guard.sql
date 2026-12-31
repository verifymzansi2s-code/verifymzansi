-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_fact_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if new.revoked_at is not null then return new; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.identity_hmac,2701));
  if internal.posting_route_identity_clash(new.owner_id,new.identity_hmac) is not null then
    raise exception 'identity cannot be accepted' using errcode='42501'; end if;
  return new;
end;
$function$;
alter function internal.posting_route_fact_guard() owner to postgres;
revoke all on function internal.posting_route_fact_guard() from public;
