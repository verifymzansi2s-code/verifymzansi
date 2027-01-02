-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_took_part(p_owner uuid, p_staff uuid, p_side text)
 RETURNS boolean
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare latest private.posting_route_permissions;
begin
  -- The latest approval of the account counts: two visits in a row are never by
  -- the same person, and who visited never approves the next one. Somebody who
  -- visited before that may come again, so three people can go on for years.
  select r.* into latest from private.posting_route_permissions r where r.owner_id=p_owner and r.route='shop_visit' order by r.granted_at desc,r.id desc limit 1;
  return (latest.id is not null and (internal.posting_route_related(latest.gathered_by,p_staff)
      or (p_side='gathering' and internal.posting_route_related(latest.approved_by,p_staff))
      or exists(select 1 from private.posting_route_cases c join private.posting_route_case_people p on p.case_id=c.id
        -- who was chosen and replaced before the visit began did nothing
        where c.permission_id=latest.id and (p.side<>'gathering' or p.staff_id=c.visitor_id or exists(select 1 from private.posting_route_case_events e
          where e.case_id=c.id and e.event='code_used' and e.actor_id=p.staff_id))
          and (p.side='gathering' or p_side='gathering') and internal.posting_route_related(p.staff_id,p_staff))))
    -- A visit that took place since then and was refused or cancelled: that
    -- visitor does not try again, and does not approve the next one.
    or exists(select 1 from private.posting_route_cases c where c.owner_id=p_owner and c.ended_at is not null and c.state<>'approved'
      and (latest.id is null or c.ended_at>latest.granted_at)
      and exists(select 1 from private.posting_route_case_events e where e.case_id=c.id and e.event in('id_matched','reported','visitor_refused'))
      and internal.posting_route_related(c.visitor_id,p_staff));
end;
$function$;
alter function internal.posting_route_took_part(uuid,uuid,text) owner to postgres;
revoke all on function internal.posting_route_took_part(uuid,uuid,text) from public;
