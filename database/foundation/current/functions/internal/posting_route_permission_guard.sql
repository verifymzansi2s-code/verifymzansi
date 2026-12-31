-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_permission_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if tg_op='UPDATE' then
    if (new.id,new.owner_id,new.route,new.route_key) is distinct from (old.id,old.owner_id,old.route,old.route_key) then
      raise exception 'an approval keeps its account and route' using errcode='23514'; end if;
    if old.ended_at is not null and (new.ended_at,new.expires_at) is distinct from (old.ended_at,old.expires_at) then
      raise exception 'an ended approval stays ended' using errcode='23514'; end if;
    if (new.gathered_by,new.approved_by,new.phone,new.registration_number,new.sign_in_email)
      is not distinct from (old.gathered_by,old.approved_by,old.phone,old.registration_number,old.sign_in_email) then return new; end if;
  end if;
  perform internal.lock_evidence_subject(new.owner_id);
  -- Two people: the one who gathered never approves, also not as another
  -- account of the same person.
  perform internal.assert_posting_route_staff(new.gathered_by,new.owner_id,'posting_route:review');
  perform internal.assert_posting_route_staff(new.approved_by,new.owner_id,'posting_route:decide');
  if internal.posting_route_related(new.gathered_by,new.approved_by) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  if not exists(select 1 from auth.mfa_factors f where f.user_id=new.owner_id and f.factor_type='totp' and f.status='verified') then
    raise exception 'the account has no second sign-in step yet' using errcode='PT409',detail='posting_route_second_step'; end if;
  if internal.public_email_domain(split_part(new.sign_in_email,'@',2)) then
    raise exception 'a company email address is required' using errcode='PT409',detail='posting_route_company_email'; end if;
  perform internal.record_posting_route_id_holds(new.owner_id);
  -- A banned, suspended or closed account gets none: its ban recorded no blocks.
  if not exists(select 1 from private.current_account_access a where a.id=new.owner_id)
    or exists(select 1 from private.posting_route_id_holds h where h.owner_id=new.owner_id and h.cleared_at is null)
    or internal.phone_number_banned_for(new.owner_id,new.phone)
    or internal.posting_route_blocked('registration_number',new.registration_number)
    or internal.posting_route_blocked('email_domain',split_part(new.sign_in_email,'@',2)) then
    raise exception 'this approval cannot be given' using errcode='PT409',detail='posting_route_not_clear'; end if;
  return new;
end;
$function$;
alter function internal.posting_route_permission_guard() owner to postgres;
revoke all on function internal.posting_route_permission_guard() from public;
