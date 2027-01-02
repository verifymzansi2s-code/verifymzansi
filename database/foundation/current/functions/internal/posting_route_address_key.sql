-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_address_key(p_address text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  return btrim(regexp_replace(lower(regexp_replace(normalize(p_address,NFKD),'[\u0300-\u036F]','','g')),'[^a-z0-9]+',' ','g'));
end;
$function$;
alter function internal.posting_route_address_key(text) owner to postgres;
revoke all on function internal.posting_route_address_key(text) from public;
