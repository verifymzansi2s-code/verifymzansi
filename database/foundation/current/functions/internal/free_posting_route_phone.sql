-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.free_posting_route_phone(p_owner uuid, p_phone text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  -- As with the release of a banned number: once two staff members released it
  -- and no block or ban of it runs, the proof of the account that is still
  -- banned ends, so that whoever holds the number now can prove it.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone-release:'||p_phone,2702));
  if not internal.phone_number_banned(p_phone)
    and not exists(select 1 from private.current_account_access a where a.id=p_owner)
    and exists(select 1 from private.posting_route_blocks b where b.owner_id=p_owner and b.kind='phone' and b.value=p_phone
      and b.released_at is not null and b.lifted_at is null) then
    update private.verification_phone_proofs p set revoked_at=clock_timestamp()
      where p.owner_id=p_owner and p.phone=p_phone and p.revoked_at is null; end if;
end;
$function$;
alter function internal.free_posting_route_phone(uuid,text) owner to postgres;
revoke all on function internal.free_posting_route_phone(uuid,text) from public;
