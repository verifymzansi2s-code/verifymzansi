-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.book_posting_route_visit(p_case uuid, p_version integer, p_at timestamp with time zone, p_consent text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); x private.posting_route_cases; number text; town text;
begin
  if p_version is null then raise exception 'the version is required' using errcode='22023'; end if;
  x:=internal.lock_posting_route_case(p_case,p_version);
  actor:=internal.price_draft_actor();
  if x.owner_id<>actor then raise exception 'shop visit not found' using errcode='PT404'; end if;
  perform internal.assert_posting_route_visit_open(x.renewal_of is not null);
  if x.state not in('drafting','booked') or x.identity_hmac is not null then
    raise exception 'this shop visit changed' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  if p_consent is null or p_consent !~ '^[a-z0-9][a-z0-9-]{0,39}$' then
    raise exception 'consent to the visit is required' using errcode='22023'; end if;
  perform internal.validate_seen_hour(p_at);
  if p_at>clock_timestamp()+interval '14 days' or p_at>=x.expires_at then
    raise exception 'choose an hour within 14 days' using errcode='22023'; end if;
  if (select count(*) from private.posting_route_case_events e where e.case_id=x.id and e.event in('booked','rebooked'))>=4 then
    raise exception 'this visit was moved too often' using errcode='PT429'; end if;
  select p.phone into number from private.verification_phone_proofs p where p.owner_id=actor and p.revoked_at is null;
  select l.city_id into town from private.verification_localities l join private.visit_cities v on v.city_id=l.city_id where l.owner_id=actor;
  if number is null or town is null or internal.phone_number_banned(number) then
    raise exception 'this account is not ready for a shop visit' using errcode='PT409',detail='posting_route_not_ready'; end if;
  perform pg_catalog.pg_advisory_xact_lock(9325,(extract(epoch from p_at)/3600)::integer);
  if p_at=any(internal.unavailable_viewing_hours(actor,null,x.id,false))
    -- Visits of that hour that still wait for a visitor each need one too.
    or not internal.posting_route_hour_fits(x.id||array(select c.id from private.posting_route_cases c
      where c.ended_at is null and c.id<>x.id and c.visit_at=p_at and c.visitor_id is null
        -- one that nobody can do any more holds up nobody else
        and exists(select 1 from internal.posting_route_visitors(c.id,c.owner_id,p_at)) order by c.id),'{}',p_at) then
    raise exception 'appointment conflict' using errcode='PT409',detail='posting_route_hour_taken'; end if;
  perform internal.void_posting_route_visit(x.id);
  update private.posting_route_cases c set state='booked',version=c.version+1,visit_at=p_at,visitor_id=null,consent_version=p_consent,
    consent_at=clock_timestamp(),details_frozen_at=clock_timestamp(),details=(c.details-'phone'-'city_id')||jsonb_build_object('phone',number,'city_id',town)
    where c.id=x.id;
  insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,case when x.state='booked' then 'rebooked' else 'booked' end,actor);
  return jsonb_build_object('case_id',x.id,'state','booked','version',x.version+1,'visit_at',p_at);
end;
$function$;
alter function internal.book_posting_route_visit(uuid,integer,timestamp with time zone,text) owner to postgres;
revoke all on function internal.book_posting_route_visit(uuid,integer,timestamp with time zone,text) from public;
