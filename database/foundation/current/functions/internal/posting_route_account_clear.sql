-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_account_clear(p_owner uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  return not exists(select 1 from private.entitlements e where e.owner_id=p_owner and e.status<>'revoked' and e.ends_at>clock_timestamp()
      and not (e.source='retail_paid' and e.package_id is null and e.slot_capacity=1))
    and (select count(distinct coalesce(e.slot_id,e.id)) from private.entitlements e where e.owner_id=p_owner and e.status<>'revoked'
      and e.ends_at>clock_timestamp())<=1
    and not exists(select 1 from private.entitlement_members m join private.entitlements e on e.id=m.entitlement_id
      where m.member_id=p_owner and e.status<>'revoked' and e.ends_at>clock_timestamp())
    -- an invitation the member can still accept (internal.get_my_package_options)
    and not exists(select 1 from private.package_team_invites i join private.slot_packages k on k.id=i.package_id
      cross join lateral internal.slot_package_now(k.owner_id) n where i.member_id=p_owner and n.package_id=k.id)
    and not exists(select 1 from private.payments p where p.owner_id=p_owner and p.status='pending'
      and (p.checkout_expires_at>clock_timestamp() or p.checkout_claim_until>clock_timestamp()
        or (p.checkout_url is null and p.created_at>clock_timestamp()-interval '30 minutes')))
    and not exists(select 1 from private.customer_invoices i where i.account_id=p_owner and i.status='issued');
end;
$function$;
alter function internal.posting_route_account_clear(uuid) owner to postgres;
revoke all on function internal.posting_route_account_clear(uuid) from public;
