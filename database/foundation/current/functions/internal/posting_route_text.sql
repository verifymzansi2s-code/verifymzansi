-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_text(p_value text, p_min integer, p_max integer)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare clean text:=internal.privacy_text(p_value,p_min,p_max);
begin
  if clean ~ '[[:cntrl:]]' then raise exception 'check the text' using errcode='22023'; end if;
  if clean ~ '([0-9][^0-9[:alpha:]]*){13}' then
    raise exception 'an ID number may not be written here' using errcode='22023',detail='posting_route_id_number'; end if;
  return clean;
end;
$function$;
alter function internal.posting_route_text(text,integer,integer) owner to postgres;
revoke all on function internal.posting_route_text(text,integer,integer) from public;
