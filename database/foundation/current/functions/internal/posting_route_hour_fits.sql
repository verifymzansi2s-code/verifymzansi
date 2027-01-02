-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_hour_fits(p_cases uuid[], p_used uuid[], p_at timestamp with time zone)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare wanted integer:=coalesce(cardinality(p_cases),0);
begin
  if wanted=0 then return true; end if;
  if wanted>8 then return false; end if;
  -- It fits exactly when every group of these visits has, together, at least as
  -- many visitors as visits. The visitors of each visit are worked out once.
  return (with can as materialized (select n.i,v.id from generate_series(1,wanted) n(i) join private.posting_route_cases c on c.id=p_cases[n.i]
        cross join lateral (select x from internal.posting_route_visitors(c.id,c.owner_id,p_at) x where not x=any(p_used)) v(id))
    select not exists(select 1 from generate_series(1,(1<<wanted)-1) g(m)
      where (select count(distinct can.id) from can where g.m&(1<<(can.i-1))<>0)<bit_count(g.m::bit(32))));
end;
$function$;
alter function internal.posting_route_hour_fits(uuid[],uuid[],timestamp with time zone) owner to postgres;
revoke all on function internal.posting_route_hour_fits(uuid[],uuid[],timestamp with time zone) from public;
