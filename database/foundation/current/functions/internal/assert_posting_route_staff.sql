-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.assert_posting_route_staff(p_staff uuid, p_owner uuid, p_capability text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  -- Staff act on a posting route only with a current role, a current accepted ID
  -- review of their own, their answer that they are independent of the account,
  -- and nothing that links them to it. Single-administrator mode changes none
  -- of this. One neutral refusal. Without an account (it was erased) only the
  -- role and the ID review are asked.
  if p_staff is null
    or not exists(select 1 from private.staff_roles s join private.staff_capabilities c on c.role=s.role and c.capability=p_capability
      where s.user_id=p_staff and s.revoked_at is null)
    or internal.current_verified_identity(p_staff) is null
    or (p_owner is not null and (internal.posting_route_related(p_staff,p_owner)
    or not coalesce((select a.independent from private.posting_route_staff_answers a
      where a.staff_id=p_staff and a.owner_id=p_owner order by a.answered_at desc,a.id desc limit 1),false))) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  if p_owner is null then return; end if;
  perform internal.assert_staff_not_referrer(p_staff,p_owner);
  if exists(select 1 from private.account_acquisitions a join private.partners p on p.id=a.partner_id
      where a.account_id=p_owner and internal.posting_route_related(p.account_id,p_staff)) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
end;
$function$;
alter function internal.assert_posting_route_staff(uuid,uuid,text) owner to postgres;
revoke all on function internal.assert_posting_route_staff(uuid,uuid,text) from public;
