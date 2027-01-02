-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.join_posting_route_case(p_case uuid, p_owner uuid, p_staff uuid, p_side text)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  perform internal.assert_posting_route_staff(p_staff,p_owner,case p_side when 'oversight' then 'posting_route:configure' else 'posting_route:review' end);
  if exists(select 1 from private.posting_route_case_people p where p.case_id=p_case and p.side<>p_side
      and (p.staff_id=p_staff or internal.posting_route_related(p.staff_id,p_staff)))
    or exists(select 1 from private.posting_route_cases c where c.id=p_case and c.identity_hmac is not null
      and internal.posting_route_own_identity(p_staff,c.identity_hmac))
    or internal.posting_route_took_part(p_owner,p_staff,p_side) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  insert into private.posting_route_case_people(case_id,staff_id,side) values(p_case,p_staff,p_side) on conflict(case_id,staff_id) do nothing;
end;
$function$;
alter function internal.join_posting_route_case(uuid,uuid,uuid,text) owner to postgres;
revoke all on function internal.join_posting_route_case(uuid,uuid,uuid,text) from public;
