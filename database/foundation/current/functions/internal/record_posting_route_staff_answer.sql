-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.record_posting_route_staff_answer(p_owner uuid, p_independent boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('posting_route:review');
begin
  -- "This is not me, not family, and they do not pay me."
  if p_owner is null or p_independent is null or actor=p_owner then
    raise exception 'an answer about another account is required' using errcode='22023'; end if;
  -- In turn with what is being decided about the account.
  perform internal.lock_evidence_subject(p_owner);
  actor:=internal.staff_actor('posting_route:review');
  insert into private.posting_route_staff_answers(staff_id,owner_id,independent) values(actor,p_owner,p_independent);
  return jsonb_build_object('owner_id',p_owner,'independent',p_independent);
end;
$function$;
alter function internal.record_posting_route_staff_answer(uuid,boolean) owner to postgres;
revoke all on function internal.record_posting_route_staff_answer(uuid,boolean) from public;
