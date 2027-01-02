-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_took_part(p_owner uuid, p_staff uuid, p_side text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  return exists(select 1 from private.posting_route_permissions r where r.owner_id=p_owner
      and (internal.posting_route_related(r.gathered_by,p_staff) or (p_side='gathering' and internal.posting_route_related(r.approved_by,p_staff))))
    or exists(select 1 from private.posting_route_cases c join private.posting_route_case_people p on p.case_id=c.id
      where c.owner_id=p_owner and c.state='approved' and (p.side='gathering' or p_side='gathering') and internal.posting_route_related(p.staff_id,p_staff))
    -- A visit that took place and was refused or cancelled: that visitor does not
    -- try again, and does not approve the next one.
    or exists(select 1 from private.posting_route_cases c where c.owner_id=p_owner and c.ended_at is not null and c.state<>'approved'
      and exists(select 1 from private.posting_route_case_events e where e.case_id=c.id and e.event in('id_matched','reported','visitor_refused'))
      and internal.posting_route_related(c.visitor_id,p_staff));
end;
$function$;
alter function internal.posting_route_took_part(uuid,uuid,text) owner to postgres;
revoke all on function internal.posting_route_took_part(uuid,uuid,text) from public;
