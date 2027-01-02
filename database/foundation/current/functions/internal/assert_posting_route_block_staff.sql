-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.assert_posting_route_block_staff(p_staff uuid, p_block uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare b private.posting_route_blocks;
begin
  select x.* into strict b from private.posting_route_blocks x where x.id=p_block;
  perform internal.assert_posting_route_staff(p_staff,b.owner_id,'account:restore');
  -- Never a detail of the staff member, now or before: what links an erased
  -- account to its details goes earlier than the block.
  if ((b.kind='identity' and (exists(select 1 from private.accepted_identity_facts f where f.owner_id=p_staff and f.identity_hmac=b.value)
        or exists(select 1 from private.posting_route_identities i where i.owner_id=p_staff and i.identity_hmac=b.value and i.corrected_at is null)))
      or (b.kind='phone' and exists(select 1 from private.verification_phone_proofs p where p.owner_id=p_staff and p.phone=b.value)
        or exists(select 1 from private.posting_route_permissions r where r.owner_id=p_staff and r.phone=b.value))) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
end;
$function$;
alter function internal.assert_posting_route_block_staff(uuid,uuid) owner to postgres;
revoke all on function internal.assert_posting_route_block_staff(uuid,uuid) from public;
