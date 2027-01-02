-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.assess_identity_upload(p_owner uuid, p_fingerprint text, p_document_sha256 text, p_selfie_sha256 text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare result jsonb:=internal.identity_upload_assessment(p_owner,p_fingerprint,p_document_sha256,p_selfie_sha256,clock_timestamp());
begin
  -- An ID refused here leaves no record, so it is noted for the posting routes,
  -- without its reason, until staff clear it. Only for an account with an open
  -- approval or while a route is open; nothing is noted for anyone else.
  if (result->>'blocked')::boolean and (exists(select 1 from private.posting_route_permissions r where r.owner_id=p_owner and r.ended_at is null)
      or internal.posting_route_mode('shop_visit')<>'off' or internal.posting_route_mode('company')<>'off') then
    perform internal.lock_evidence_subject(p_owner);
    -- One open note per account, as old as its last refusal; none once an ID
    -- was accepted or the approval ended while this waited.
    if not exists(select 1 from private.accepted_identity_facts f where f.owner_id=p_owner and f.revoked_at is null)
      and (exists(select 1 from private.posting_route_permissions r where r.owner_id=p_owner and r.ended_at is null)
        or internal.posting_route_mode('shop_visit')<>'off' or internal.posting_route_mode('company')<>'off') then
      update private.posting_route_id_holds h set held_at=clock_timestamp() where h.owner_id=p_owner and h.source='upload' and h.cleared_at is null;
      if not found then
        insert into private.posting_route_id_holds(owner_id,source,source_id) values(p_owner,'upload',gen_random_uuid()); end if;
    end if;
  end if;
  return result;
end;
$function$;
alter function internal.assess_identity_upload(uuid,text,text,text) owner to postgres;
revoke all on function internal.assess_identity_upload(uuid,text,text,text) from public;
grant execute on function internal.assess_identity_upload(uuid,text,text,text) to service_role;
