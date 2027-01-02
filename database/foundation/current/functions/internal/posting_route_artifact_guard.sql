-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_artifact_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if (new.purpose='route_visit_photo') is distinct from
    exists(select 1 from private.evidence_cases c where c.id=new.case_id and c.kind='posting_route') then
    raise exception 'this file does not belong to this case' using errcode='23514'; end if;
  return new;
end;
$function$;
alter function internal.posting_route_artifact_guard() owner to postgres;
revoke all on function internal.posting_route_artifact_guard() from public;
