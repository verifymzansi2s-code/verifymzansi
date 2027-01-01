-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_partner_conflict(p_partner uuid, p_owner uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  -- The partner is the account itself, shares a phone or email with it, or is
  -- linked to a staff member who worked on one of its approvals.
  select internal.posting_route_related(p_partner,p_owner)
    or exists(select 1 from private.posting_route_permissions r where r.owner_id=p_owner
      and (internal.posting_route_related(p_partner,r.gathered_by) or internal.posting_route_related(p_partner,r.approved_by)));
$function$;
alter function internal.posting_route_partner_conflict(uuid,uuid) owner to postgres;
revoke all on function internal.posting_route_partner_conflict(uuid,uuid) from public;
