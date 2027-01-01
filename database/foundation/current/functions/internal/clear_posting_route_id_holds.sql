-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.clear_posting_route_id_holds(p_owner uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('account:restore'); note text; cleared integer;
begin
  note:=internal.retention_reason(p_reason);
  perform internal.lock_evidence_subject(p_owner);
  actor:=internal.staff_actor('account:restore');
  perform internal.assert_posting_route_staff(actor,p_owner,'account:restore');
  perform internal.record_posting_route_id_holds(p_owner);
  -- An ID that is banned or blocked is not cleared here: lift that first.
  if exists(select 1 from private.verification_identity_submissions s where s.owner_id=p_owner
      and (internal.posting_route_blocked('identity',s.identity_hmac) or exists(select 1 from private.banned_identities b
        where b.identity_hmac=s.identity_hmac and b.retain_until>clock_timestamp()))) then
    raise exception 'this cannot be cleared' using errcode='PT409',detail='posting_route_not_clear'; end if;
  update private.posting_route_id_holds h set cleared_by=actor,cleared_at=clock_timestamp(),clear_reason=note
    where h.owner_id=p_owner and h.cleared_at is null;
  get diagnostics cleared=row_count;
  return jsonb_build_object('owner_id',p_owner,'cleared',cleared);
end;
$function$;
alter function internal.clear_posting_route_id_holds(uuid,text) owner to postgres;
revoke all on function internal.clear_posting_route_id_holds(uuid,text) from public;
