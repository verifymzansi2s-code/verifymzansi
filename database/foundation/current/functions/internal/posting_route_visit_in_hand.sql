-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_visit_in_hand(p_case uuid)
 RETURNS private.posting_route_cases
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:review'); x private.posting_route_cases;
begin
  x:=internal.lock_posting_route_case(p_case,null);
  actor:=internal.staff_actor('posting_route:review');
  if x.visitor_id is distinct from actor then raise exception 'shop visit not found' using errcode='PT404'; end if;
  perform internal.join_posting_route_case(x.id,x.owner_id,actor,'gathering');
  if x.state<>'booked' or x.identity_hmac is null or clock_timestamp()>=x.visit_at+interval '3 hours' then
    raise exception 'the visit is not now' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  return x;
end;
$function$;
alter function internal.posting_route_visit_in_hand(uuid) owner to postgres;
revoke all on function internal.posting_route_visit_in_hand(uuid) from public;
