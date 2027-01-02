-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.invite_posting_route_renewal(p_permission uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:configure'); r private.posting_route_permissions; subject uuid; last_visit uuid; visit uuid;
begin
  select x.owner_id into subject from private.posting_route_permissions x where x.id=p_permission;
  if subject is null then raise exception 'approval unavailable' using errcode='PT409',detail='posting_route_stop_changed'; end if;
  perform internal.lock_evidence_subject(subject);
  actor:=internal.staff_actor('posting_route:configure');
  perform internal.assert_posting_route_visit_open(true);
  perform internal.assert_posting_route_staff(actor,subject,'posting_route:configure');
  select x.* into r from private.posting_route_permissions x where x.id=p_permission for update;
  select c.id into last_visit from private.posting_route_cases c where c.permission_id=p_permission order by c.ended_at desc,c.id desc limit 1;
  if r.id is null or r.route<>'shop_visit' or r.ended_at is not null or r.stopped_at is not null or r.expires_at<=clock_timestamp()+interval '7 days' or last_visit is null then
    raise exception 'this approval is not running' using errcode='PT409',detail='posting_route_stop_changed'; end if;
  if exists(select 1 from private.posting_route_cases c where c.owner_id=subject and c.ended_at is null) then
    raise exception 'a shop visit is already open' using errcode='PT409',detail='posting_route_visit_open'; end if;
  perform internal.record_posting_route_id_holds(subject);
  if internal.posting_route_held(r.id) or not exists(select 1 from private.current_account_access a where a.id=subject)
    or internal.current_verified_identity(subject) is not null
    or not exists(select 1 from auth.mfa_factors f where f.user_id=subject and f.factor_type='totp' and f.status='verified')
    or not exists(select 1 from private.verification_phone_proofs p where p.owner_id=subject and p.revoked_at is null
      and not internal.phone_number_banned(p.phone))
    or not exists(select 1 from private.verification_localities l join private.visit_cities v on v.city_id=l.city_id where l.owner_id=subject) then
    raise exception 'this account is not ready for a shop visit' using errcode='PT409',detail='posting_route_not_ready'; end if;
  insert into private.evidence_cases(subject_id,kind) values(subject,'posting_route') returning id into visit;
  -- It can be finished only while the approval runs, so it ends with it.
  insert into private.posting_route_cases(id,owner_id,invited_by,renewal_of,expires_at)
    values(visit,subject,actor,last_visit,least(statement_timestamp()+interval '30 days',r.expires_at));
  perform internal.join_posting_route_case(visit,subject,actor,'oversight');
  insert into private.posting_route_case_events(case_id,event,actor_id) values(visit,'invited',actor);
  return jsonb_build_object('case_id',visit,'state','invited','version',1);
end;
$function$;
alter function internal.invite_posting_route_renewal(uuid) owner to postgres;
revoke all on function internal.invite_posting_route_renewal(uuid) from public;
