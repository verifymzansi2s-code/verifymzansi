-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_id_refused()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare subject uuid;
begin
  if tg_table_name='identity_checks' then subject:=new.owner_id;
  else select c.subject_id into subject from private.evidence_cases c where c.id=new.case_id; end if;
  if exists(select 1 from private.posting_route_permissions r where r.owner_id=subject and r.ended_at is null) then
    perform internal.record_posting_route_id_holds(subject); end if;
  return null;
end;
$function$;
alter function internal.posting_route_id_refused() owner to postgres;
revoke all on function internal.posting_route_id_refused() from public;
