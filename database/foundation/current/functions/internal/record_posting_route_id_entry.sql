-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.record_posting_route_id_entry(p_case uuid, p_version integer, p_code uuid, p_actor uuid, p_session uuid, p_fingerprint text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare x private.posting_route_cases; code private.posting_route_case_codes; me text; other text; now_at timestamptz;
begin
  if p_version is null or p_code is null or p_actor is null or p_session is null or p_fingerprint is null or p_fingerprint !~ '^[A-Za-z0-9_-]{42}[AEIMQUYcgkosw048]$' then
    raise exception 'a checked entry is required' using errcode='22023'; end if;
  x:=internal.lock_posting_route_case(p_case,p_version); now_at:=clock_timestamp();
  me:=case p_actor when x.owner_id then 'owner' when x.visitor_id then 'visitor' end;
  if me is null then raise exception 'shop visit not found' using errcode='PT404'; end if;
  perform internal.assert_posting_route_visit_open(x.renewal_of is not null);
  -- Nothing below waits for anybody: the time is of now.
  perform internal.join_posting_route_case(x.id,x.owner_id,x.visitor_id,'gathering');
  now_at:=clock_timestamp();
  select * into code from private.posting_route_case_codes c where c.id=p_code and c.case_id=x.id and c.case_version=x.version
    and c.visitor_id=x.visitor_id and c.used_at is not null and c.expires_at>now_at;
  -- Both are still signed in as they were when the code was shown and scanned.
  if not found or x.state<>'booked' or x.identity_hmac is not null or now_at<x.visit_at or now_at>=x.visit_at+interval '1 hour'
    or p_session<>(case me when 'owner' then code.owner_session else code.visitor_session end)
    or (select count(*) from auth.sessions s where s.aal='aal2' and (s.not_after is null or s.not_after>now_at)
      and ((s.id=code.owner_session and s.user_id=x.owner_id) or (s.id=code.visitor_session and s.user_id=x.visitor_id)))<>2
    or (select count(*) from private.current_account_access a where a.id in(x.owner_id,x.visitor_id))<>2 then
    raise exception 'show a new code' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  if (select count(*) from private.posting_route_case_events e where e.case_id=x.id and e.event in('id_mismatch','id_conflict') and e.created_at>=x.visit_at)>=3
    or (select count(*) from private.posting_route_case_events e join private.posting_route_cases c on c.id=e.case_id
      where c.owner_id=x.owner_id and e.event in('id_mismatch','id_conflict') and e.created_at>now_at-interval '24 hours')>=5 then
    return jsonb_build_object('status','stopped'); end if;
  insert into private.posting_route_case_entries(case_id,side,case_version,code_id,session_id,identity_hmac,expires_at)
    values(x.id,me,x.version,code.id,p_session,p_fingerprint,code.expires_at)
    on conflict(case_id,side) do update set identity_hmac=excluded.identity_hmac,case_version=excluded.case_version,code_id=excluded.code_id,
      session_id=excluded.session_id,expires_at=excluded.expires_at;
  select e.identity_hmac into other from private.posting_route_case_entries e where e.case_id=x.id and e.side<>me
    and e.case_version=x.version and e.code_id=code.id and e.expires_at>now_at;
  if other is null then return jsonb_build_object('status','waiting'); end if;
  delete from private.posting_route_case_entries e where e.case_id=x.id;
  if other<>p_fingerprint then
    insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,'id_mismatch',p_actor);
    return jsonb_build_object('status','different'); end if;
  -- The number of somebody who works on this visit confirms nobody: staff see why.
  if exists(select 1 from private.posting_route_case_people p where p.case_id=x.id and internal.posting_route_own_identity(p.staff_id,p_fingerprint)) then
    insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,'id_conflict',p_actor);
    return jsonb_build_object('status','different'); end if;
  update private.posting_route_cases c set identity_hmac=p_fingerprint where c.id=x.id;
  insert into private.posting_route_case_events(case_id,event,actor_id) values(x.id,'id_matched',p_actor);
  return jsonb_build_object('status','same');
end;
$function$;
alter function internal.record_posting_route_id_entry(uuid,integer,uuid,uuid,uuid,text) owner to postgres;
revoke all on function internal.record_posting_route_id_entry(uuid,integer,uuid,uuid,uuid,text) from public;
