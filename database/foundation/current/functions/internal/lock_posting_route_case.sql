-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.lock_posting_route_case(p_case uuid, p_version integer)
 RETURNS private.posting_route_cases
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare x private.posting_route_cases; owner uuid;
begin
  select c.owner_id into owner from private.posting_route_cases c where c.id=p_case;
  if owner is null then raise exception 'shop visit not found' using errcode='PT404'; end if;
  perform internal.lock_evidence_subject(owner);
  select * into x from private.posting_route_cases c where c.id=p_case for update;
  if not found then raise exception 'shop visit not found' using errcode='PT404'; end if;
  if x.ended_at is not null or x.expires_at<=clock_timestamp() or (p_version is not null and x.version<>p_version) then
    raise exception 'this shop visit changed' using errcode='PT409',detail='posting_route_visit_changed'; end if;
  return x;
end;
$function$;
alter function internal.lock_posting_route_case(uuid,integer) owner to postgres;
revoke all on function internal.lock_posting_route_case(uuid,integer) from public;
