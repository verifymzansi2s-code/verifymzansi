-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_visitors(p_case uuid, p_owner uuid, p_at timestamp with time zone)
 RETURNS SETOF uuid
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  return query select r.user_id from private.staff_roles r
    join private.staff_capabilities c on c.role=r.role and c.capability='posting_route:review'
    join private.current_account_access a on a.id=r.user_id
    where r.revoked_at is null and r.user_id<>p_owner and internal.current_verified_identity(r.user_id) is not null
      and not exists(select 1 from private.posting_route_case_people p where p.case_id=p_case and p.side='oversight'
        and (p.staff_id=r.user_id or internal.posting_route_related(p.staff_id,r.user_id)))
      and not internal.posting_route_related(r.user_id,p_owner)
      and not internal.posting_route_took_part(p_owner,r.user_id,'gathering')
      -- What join_posting_route_case asks too; who has not answered yet still can.
      and coalesce((select a.independent from private.posting_route_staff_answers a
        where a.staff_id=r.user_id and a.owner_id=p_owner order by a.answered_at desc,a.id desc limit 1),true)
      and not exists(select 1 from private.account_acquisitions a join private.partners p on p.id=a.partner_id
        where a.account_id=p_owner and internal.posting_route_related(p.account_id,r.user_id))
      and not p_at=any(internal.unavailable_viewing_hours(p_owner,r.user_id,p_case,false));
end;
$function$;
alter function internal.posting_route_visitors(uuid,uuid,timestamp with time zone) owner to postgres;
revoke all on function internal.posting_route_visitors(uuid,uuid,timestamp with time zone) from public;
