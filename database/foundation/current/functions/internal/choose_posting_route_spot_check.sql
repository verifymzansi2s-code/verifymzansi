-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.choose_posting_route_spot_check(p_permission uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('posting-route-spot-check',2703));
  if (select count(*) from private.posting_route_permissions r where r.route='shop_visit')<=10 or random()<0.2
    or not exists(select 1 from (select r.id from private.posting_route_permissions r where r.route='shop_visit' and r.id<>p_permission
        order by r.granted_at desc,r.id desc limit 4) last
      join private.posting_route_permission_events e on e.permission_id=last.id and e.event='spot_chosen') then
    insert into private.posting_route_permission_events(permission_id,event) values(p_permission,'spot_chosen'); end if;
end;
$function$;
alter function internal.choose_posting_route_spot_check(uuid) owner to postgres;
revoke all on function internal.choose_posting_route_spot_check(uuid) from public;
