-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_hour_fits(p_cases uuid[], p_used uuid[], p_at timestamp with time zone)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare v uuid; subject uuid;
begin
  if coalesce(cardinality(p_cases),0)=0 then return true; end if;
  select c.owner_id into subject from private.posting_route_cases c where c.id=p_cases[1];
  for v in select x from internal.posting_route_visitors(p_cases[1],subject,p_at) x where not x=any(p_used) order by 1 loop
    if internal.posting_route_hour_fits(p_cases[2:],p_used||v,p_at) then return true; end if;
  end loop;
  return false;
end;
$function$;
alter function internal.posting_route_hour_fits(uuid[],uuid[],timestamp with time zone) owner to postgres;
revoke all on function internal.posting_route_hour_fits(uuid[],uuid[],timestamp with time zone) from public;
