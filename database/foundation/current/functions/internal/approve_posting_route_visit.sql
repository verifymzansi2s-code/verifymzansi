-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.approve_posting_route_visit(p_case uuid, p_version integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:configure'); x private.posting_route_cases; before private.posting_route_permissions; permission uuid; given timestamptz; ends timestamptz;
begin
  if p_version is null then raise exception 'the version is required' using errcode='22023'; end if;
  x:=internal.lock_posting_route_case(p_case,p_version);
  actor:=internal.staff_actor('posting_route:configure');
  perform internal.assert_posting_route_visit_open(x.renewal_of is not null);
  perform internal.join_posting_route_case(x.id,x.owner_id,actor,'oversight');
  if x.state<>'calling' or x.identity_hmac is null or x.confirmed_name is null then
    raise exception 'this shop visit changed' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  -- The person, then the phone number, as everywhere: what a ban or a release
  -- changes now is seen by the guards below.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(x.identity_hmac,2701));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone-release:'||(x.details->>'phone'),2702));
  -- Everybody who ever did something, replaced visitors too, on one side only,
  -- and nobody whom an earlier visit excludes.
  if exists(select 1 from private.posting_route_case_people p where p.case_id=x.id and internal.posting_route_took_part(x.owner_id,p.staff_id,p.side)) or exists(select 1 from private.posting_route_case_people g join private.posting_route_case_people o on o.case_id=g.case_id and o.side='oversight'
      where g.case_id=x.id and g.side='gathering' and internal.posting_route_related(g.staff_id,o.staff_id)) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  if (select c.confirmed from private.posting_route_case_calls c where c.case_id=x.id and c.kind='number' order by c.called_at desc,c.id desc limit 1) is distinct from true
    or (select c.confirmed from private.posting_route_case_calls c where c.case_id=x.id and c.kind='video' order by c.called_at desc,c.id desc limit 1) is distinct from true
    or (select max(c.called_at) from private.posting_route_case_calls c where c.case_id=x.id and c.kind='video')
      <=(select max(c.called_at) from private.posting_route_case_calls c where c.case_id=x.id and c.kind='number') then
    raise exception 'both calls must be confirmed' using errcode='PT409',detail='posting_route_calls'; end if;
  if (select count(*) from private.posting_route_case_photos p join private.evidence_artifacts a on a.id=p.artifact_id
      where p.case_id=x.id and p.case_version<=x.version and a.state='clean' and a.content_sha256=p.content_digest)<3
    or not exists(select 1 from private.posting_route_case_photos p join private.evidence_artifacts a on a.id=p.artifact_id
      where p.case_id=x.id and p.owner_shown and a.state='clean' and a.content_sha256=p.content_digest) then
    raise exception 'three photographs, one with the owner, are required' using errcode='PT409',detail='posting_route_photos'; end if;
  -- A renewal: the same person as before, or it is a new owner and a new visit.
  if x.renewal_of is not null then
    select r.* into before from private.posting_route_cases c join private.posting_route_permissions r on r.id=c.permission_id
      where c.id=x.renewal_of for update of r;
    if before.id is null or before.owner_id<>x.owner_id or before.stopped_at is not null
      or before.ended_at is not null or before.expires_at<=clock_timestamp() then
      raise exception 'this approval is not running' using errcode='PT409',detail='posting_route_stop_changed'; end if;
    if not exists(select 1 from private.posting_route_identities i where i.permission_id=before.id and i.corrected_at is null and i.identity_hmac=x.identity_hmac) then
      raise exception 'this is not the person approved before' using errcode='PT409',detail='posting_route_other_person'; end if;
  end if;
  if exists(select 1 from private.posting_route_permissions r join private.posting_route_permission_events e on e.permission_id=r.id and e.event='spot_chosen'
      where r.owner_id=x.owner_id and not exists(select 1 from private.posting_route_permission_events d where d.permission_id=r.id and d.event in('spot_passed','spot_failed'))) then
    raise exception 'the second look at the earlier approval comes first' using errcode='PT409',detail='posting_route_second_look'; end if;
  -- A look that went wrong after the approval had ended stopped nothing: somebody
  -- else than who gave that approval decides now.
  if exists(select 1 from (select r.id,r.approved_by from private.posting_route_permissions r where r.owner_id=x.owner_id and r.route='shop_visit'
        order by r.granted_at desc,r.id desc limit 1) latest
      join private.posting_route_permission_events e on e.permission_id=latest.id and e.event='spot_failed'
      where not exists(select 1 from private.posting_route_stops s where s.permission_id=latest.id) and internal.posting_route_related(latest.approved_by,actor)) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  if exists(select 1 from private.posting_route_permissions r where r.owner_id=x.owner_id and ((r.ended_at is null and r.id is distinct from before.id)
      or exists(select 1 from private.posting_route_stops s where s.permission_id=r.id and s.restored_at is null)))
    or not exists(select 1 from private.verification_localities l where l.owner_id=x.owner_id and l.city_id=x.details->>'city_id')
    or not internal.posting_route_account_clear(x.owner_id) then
    raise exception 'this approval cannot be given' using errcode='PT409',detail='posting_route_not_clear'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('posting-route-spot-check',2703));
  given:=clock_timestamp(); ends:=given+interval '12 months';
  if before.id is not null then perform internal.end_posting_route(x.owner_id,'A new visit renewed this approval.'); end if;
  begin
    insert into private.posting_route_permissions(owner_id,route,approved_name,phone,city_id,address_text,gathered_by,approved_by,granted_at,expires_at)
      values(x.owner_id,'shop_visit',x.details->>'name',x.details->>'phone',x.details->>'city_id',x.details->>'address',x.visitor_id,actor,given,ends)
      returning id into permission;
  exception when unique_violation then
    -- One running approval for one address in a town.
    raise exception 'another approved shop has this address' using errcode='PT409',detail='posting_route_same_address';
  end;
  insert into private.posting_route_identities(permission_id,owner_id,identity_hmac,confirmed_name) values(permission,x.owner_id,x.identity_hmac,x.confirmed_name);
  insert into private.posting_route_permission_events(permission_id,event,actor_id) values(permission,case when before.id is null then 'granted' else 'renewed' end,actor);
  -- A renewal for the same person and the same shop: what was approved before stays
  -- approved.
  -- With another name, address, town, kind of premises or phone number the posts
  -- leave the site until they are reviewed again.
  if before.id is not null then
    update private.frontend_post_approval_snapshots s set basis=permission from private.posts p
      where p.id=s.post_id and p.owner_id=x.owner_id and s.basis=before.id
        and exists(select 1 from private.posting_route_permissions r join private.posting_route_cases c on c.id=x.renewal_of
          where r.id=permission and (r.approved_name,r.address_key,r.city_id,r.phone)=(before.approved_name,before.address_key,before.city_id,before.phone)
            and c.details->>'premises'=x.details->>'premises'); end if;
  -- Nothing else of the account stays on the site, also not from before a first approval.
  perform internal.pause_posting_route_posts(x.owner_id);
  perform internal.choose_posting_route_spot_check(permission);
  perform internal.end_posting_route_case(x.id,'approved','approved',actor);
  -- The person stands with the approval from now on, and only there: what is
  -- corrected there must not come back from here.
  update private.posting_route_cases c set permission_id=permission,identity_hmac=null,confirmed_name=null where c.id=x.id;
  perform internal.staff_actor('posting_route:configure');
  return jsonb_build_object('case_id',x.id,'state','approved','permission_id',permission,'expires_at',ends);
end;
$function$;
alter function internal.approve_posting_route_visit(uuid,integer) owner to postgres;
revoke all on function internal.approve_posting_route_visit(uuid,integer) from public;
