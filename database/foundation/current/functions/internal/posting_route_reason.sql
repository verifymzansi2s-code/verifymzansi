-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_reason(p_reason text)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare note text:=internal.retention_reason(btrim(p_reason));
begin
  -- The text rule of the posting route tables.
  if note ~ '^[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]|[ \u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]$|[\u0001-\u001F\u007F-\u009F\u00AD\u034F\u061C\u115F\u1160\u17B4\u17B5\u180B-\u180F\u200B-\u200F\u2028-\u202E\u2060-\u206F\u2800\u3164\uFE00-\uFE0F\uFEFF\uFFA0\uFFF9-\uFFFB\U000E0000-\U000E0FFF]' then
    raise exception 'remove hidden formatting characters' using errcode='22023'; end if;
  if char_length(note) not between 5 and 500 then
    raise exception 'a reason of 5 to 500 characters required' using errcode='22023'; end if;
  return note;
end;
$function$;
alter function internal.posting_route_reason(text) owner to postgres;
revoke all on function internal.posting_route_reason(text) from public;
