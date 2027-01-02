-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.cancel_posting_route_visit(p_case uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); x private.posting_route_cases;
begin
  x:=internal.lock_posting_route_case(p_case,null);
  actor:=internal.price_draft_actor();
  if x.owner_id<>actor then raise exception 'shop visit not found' using errcode='PT404'; end if;
  perform internal.end_posting_route_case(x.id,'cancelled','owner',actor);
  return jsonb_build_object('case_id',x.id,'state','cancelled');
end;
$function$;
alter function internal.cancel_posting_route_visit(uuid) owner to postgres;
revoke all on function internal.cancel_posting_route_visit(uuid) from public;
