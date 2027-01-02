-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_permission_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
-- address_key is generated after this trigger.
declare life constant text[]:=array['expires_at','paused_at','pause_reason','stopped_at','stop_reason','ended_at','end_reason','address_key'];
  details constant text[]:=array['approved_name','phone','sign_in_email','address_text','address_key','registration_number','details_cleared_at'];
begin
  if tg_op='UPDATE' then
    -- The clean-up removes the details of an approval that ended long ago and
    -- nothing else; a check of the table makes sure that they all go.
    if old.details_cleared_at is null and new.details_cleared_at is not null and old.ended_at is not null
      and current_setting('vm.retention',true)='on' and (to_jsonb(new)-details)=(to_jsonb(old)-details) then return new; end if;
    -- Only a pause, a stop, the end or an earlier expiry may be recorded. Any
    -- other change, and a longer term, is a new approval.
    if (to_jsonb(new)-life) is distinct from (to_jsonb(old)-life) or new.expires_at>old.expires_at then
      raise exception 'an approval is not changed' using errcode='23514'; end if;
    if old.ended_at is not null and (to_jsonb(new)-'address_key'::text) is distinct from (to_jsonb(old)-'address_key'::text) then
      raise exception 'an ended approval stays ended' using errcode='23514'; end if;
    -- Only two staff members undo a stop (internal.review_posting_route_restore).
    if old.stopped_at is not null and (new.stopped_at,new.stop_reason) is distinct from (old.stopped_at,old.stop_reason)
      and not (new.stopped_at is null and new.stop_reason is null and exists(select 1 from private.posting_route_stops s
        where s.permission_id=new.id and s.stopped_at=old.stopped_at and s.restored_at is not null)) then
      raise exception 'a stop is not undone here' using errcode='23514'; end if;
    return new;
  end if;
  perform internal.lock_evidence_subject(new.owner_id);
  -- No change of name while this is being given.
  perform 1 from private.profiles p where p.account_id=new.owner_id for update;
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
    -- Only the phone number the owner proves now, and the company mailbox the
    -- owner signs in with: a ban may block what stands here.
    or not exists(select 1 from private.verification_phone_proofs p where p.owner_id=new.owner_id and p.revoked_at is null and p.phone=new.phone)
    or exists(select 1 from private.accepted_identity_facts f where f.owner_id=new.owner_id and f.revoked_at is null)
    or (new.route='company' and not exists(select 1 from auth.users u where u.id=new.owner_id
      and u.email_confirmed_at is not null and lower(u.email)=new.sign_in_email)) then
    raise exception 'this approval cannot be given' using errcode='PT409',detail='posting_route_not_clear'; end if;
  return new;
end;
$function$;
alter function internal.posting_route_permission_guard() owner to postgres;
revoke all on function internal.posting_route_permission_guard() from public;
