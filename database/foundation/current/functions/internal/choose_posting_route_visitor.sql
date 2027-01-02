-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.choose_posting_route_visitor(p_case uuid, p_version integer, p_visitor uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:configure'); x private.posting_route_cases; waiting uuid[];
begin
  if p_version is null then raise exception 'the version is required' using errcode='22023'; end if;
  x:=internal.lock_posting_route_case(p_case,p_version);
  actor:=internal.staff_actor('posting_route:configure');
  perform internal.assert_posting_route_visit_open(x.renewal_of is not null);
  perform internal.join_posting_route_case(x.id,x.owner_id,actor,'oversight');
  if p_visitor is null or p_visitor=actor then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  if x.state<>'booked' or x.visit_at<=clock_timestamp() or x.identity_hmac is not null then
    raise exception 'this shop visit changed' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  -- One running approval for one address in a town: known before anybody travels.
  if exists(select 1 from private.posting_route_permissions r where r.ended_at is null and r.owner_id<>x.owner_id and r.city_id=x.details->>'city_id'
      and r.address_key=internal.posting_route_address_key(x.details->>'address')) then
    raise exception 'another approved shop has this address' using errcode='PT409',detail='posting_route_same_address'; end if;
  perform internal.join_posting_route_case(x.id,x.owner_id,p_visitor,'gathering');
  perform pg_catalog.pg_advisory_xact_lock(9325,(extract(epoch from x.visit_at)/3600)::integer);
  if not exists(select 1 from internal.posting_route_visitors(x.id,x.owner_id,x.visit_at) v where v=p_visitor) then
    raise exception 'appointment conflict' using errcode='PT409',detail='posting_route_hour_taken'; end if;
  -- Not the one person another visit of that hour needs, while somebody else can
  -- go. Who was chosen here before is free again.
  update private.posting_route_cases c set visitor_id=null where c.id=x.id;
  waiting:=array(select c.id from private.posting_route_cases c
    where c.ended_at is null and c.id<>x.id and c.visit_at=x.visit_at and c.visitor_id is null order by c.id);
  if not internal.posting_route_hour_fits(waiting,array[p_visitor],x.visit_at) and internal.posting_route_hour_fits(x.id||waiting,'{}',x.visit_at) then
    raise exception 'another visit needs this visitor' using errcode='PT409',detail='posting_route_visitor_needed'; end if;
  perform internal.void_posting_route_visit(x.id);
  update private.posting_route_cases c set visitor_id=p_visitor,version=c.version+1 where c.id=x.id;
  insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,'visitor_chosen',actor);
  return jsonb_build_object('case_id',x.id,'state','booked','version',x.version+1,'visitor_id',p_visitor);
end;
$function$;
alter function internal.choose_posting_route_visitor(uuid,integer,uuid) owner to postgres;
revoke all on function internal.choose_posting_route_visitor(uuid,integer,uuid) from public;
