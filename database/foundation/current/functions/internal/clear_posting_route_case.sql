-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.clear_posting_route_case(p_case uuid)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  update private.posting_route_cases c set details=null,identity_hmac=null,confirmed_name=null,visit_word=null,report=null,cleared_at=clock_timestamp()
    where c.id=p_case and c.ended_at is not null and c.cleared_at is null;
  if not found then return false; end if;
  delete from private.posting_route_case_calls k where k.case_id=p_case;
  update private.posting_route_case_photos p set latitude=null,longitude=null where p.case_id=p_case;
  return true;
end;
$function$;
alter function internal.clear_posting_route_case(uuid) owner to postgres;
revoke all on function internal.clear_posting_route_case(uuid) from public;
