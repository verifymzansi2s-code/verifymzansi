-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_ban_effect()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare v record;
begin
  if tg_op='UPDATE' then
    update private.posting_route_blocks b set lifted_at=new.lifted_at,lifted_by=new.lifted_by
      where b.restriction_id=new.id and b.lifted_at is null;
    return null;
  end if;
  if not exists(select 1 from private.posting_route_permissions r where r.owner_id=new.account_id) then return null; end if;
  -- Only what was checked for an approval of the banned account, and phone
  -- numbers it proved by code. A number another person proves now stays free.
  -- The address is a flag for staff and blocks nobody.
  for v in
    select 'identity' as kind,i.identity_hmac as value from private.posting_route_identities i where i.owner_id=new.account_id
    union select 'phone',p.phone from (
        select r.phone from private.posting_route_permissions r where r.owner_id=new.account_id
        union select h.phone from private.verification_phone_proofs h where h.owner_id=new.account_id) p
      where not exists(select 1 from private.verification_phone_proofs o where o.phone=p.phone and o.revoked_at is null
        and not internal.same_identity(o.owner_id,new.account_id))
    union select 'registration_number',r.registration_number from private.posting_route_permissions r
      where r.owner_id=new.account_id and r.registration_number is not null
    union select 'email_domain',split_part(r.sign_in_email,'@',2) from private.posting_route_permissions r
      where r.owner_id=new.account_id and r.sign_in_email is not null
        and not internal.public_email_domain(split_part(r.sign_in_email,'@',2))
    union select 'address',r.city_id||' '||r.address_key from private.posting_route_permissions r
      where r.owner_id=new.account_id and r.address_key is not null
    order by 1,2
  loop
    if v.kind='identity' then
      perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v.value,2701)); end if;
    insert into private.posting_route_blocks(kind,value,owner_id,restriction_id,blocked_at,retain_until)
      values(v.kind,v.value,new.account_id,new.id,new.starts_at,new.starts_at+interval '5 years')
      on conflict(restriction_id,kind,value) do nothing;
  end loop;
  return null;
end;
$function$;
alter function internal.posting_route_ban_effect() owner to postgres;
revoke all on function internal.posting_route_ban_effect() from public;
