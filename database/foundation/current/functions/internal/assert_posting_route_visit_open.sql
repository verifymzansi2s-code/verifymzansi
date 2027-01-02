-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.assert_posting_route_visit_open(p_renewal boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare m text;
begin
  select s.mode into m from private.posting_route_settings s where s.route='shop_visit' for share;
  if not coalesce(m='on' or (p_renewal and m='existing_only'),false) then
    raise exception 'shop visits are not open' using errcode='PT409',detail='posting_route_not_ready'; end if;
end;
$function$;
alter function internal.assert_posting_route_visit_open(boolean) owner to postgres;
revoke all on function internal.assert_posting_route_visit_open(boolean) from public;
