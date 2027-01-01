-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_blocked(p_kind text, p_value text)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  -- A running block on one confirmed value. Flags never block.
  select exists(select 1 from private.posting_route_blocks b
    where b.kind=p_kind and b.value=p_value and b.kind not in ('address','email_domain')
      and b.lifted_at is null and b.released_at is null and b.retain_until>clock_timestamp());
$function$;
alter function internal.posting_route_blocked(text,text) owner to postgres;
revoke all on function internal.posting_route_blocked(text,text) from public;
