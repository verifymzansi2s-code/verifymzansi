-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.invite_posting_route_visit(p_owner uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:configure'); visit uuid;
begin
  if p_owner is null or actor=p_owner then raise exception 'another account is required' using errcode='22023'; end if;
  perform internal.lock_evidence_subject(p_owner);
  actor:=internal.staff_actor('posting_route:configure');
  perform internal.assert_posting_route_visit_open(false);
  perform internal.assert_posting_route_staff(actor,p_owner,'posting_route:configure');
  if exists(select 1 from private.posting_route_cases c where c.owner_id=p_owner and c.ended_at is null) then
    raise exception 'a shop visit is already open' using errcode='PT409',detail='posting_route_visit_open'; end if;
  perform internal.record_posting_route_id_holds(p_owner);
  if not exists(select 1 from private.current_account_access a where a.id=p_owner)
    or exists(select 1 from private.staff_roles s where s.user_id=p_owner and s.revoked_at is null)
    or internal.current_verified_identity(p_owner) is not null
    or exists(select 1 from private.posting_route_permissions r where r.owner_id=p_owner and r.ended_at is null)
    or exists(select 1 from private.posting_route_id_holds h where h.owner_id=p_owner and h.cleared_at is null)
    or not exists(select 1 from auth.mfa_factors f where f.user_id=p_owner and f.factor_type='totp' and f.status='verified')
    or not exists(select 1 from private.verification_phone_proofs p where p.owner_id=p_owner and p.revoked_at is null
      and not internal.phone_number_banned(p.phone))
    or not exists(select 1 from private.verification_localities l join private.visit_cities v on v.city_id=l.city_id where l.owner_id=p_owner) then
    raise exception 'this account is not ready for a shop visit' using errcode='PT409',detail='posting_route_not_ready'; end if;
  insert into private.evidence_cases(subject_id,kind) values(p_owner,'posting_route') returning id into visit;
  insert into private.posting_route_cases(id,owner_id,invited_by) values(visit,p_owner,actor);
  perform internal.join_posting_route_case(visit,p_owner,actor,'oversight');
  insert into private.posting_route_case_events(case_id,event,actor_id) values(visit,'invited',actor);
  return jsonb_build_object('case_id',visit,'state','invited','version',1);
end;
$function$;
alter function internal.invite_posting_route_visit(uuid) owner to postgres;
revoke all on function internal.invite_posting_route_visit(uuid) from public;
