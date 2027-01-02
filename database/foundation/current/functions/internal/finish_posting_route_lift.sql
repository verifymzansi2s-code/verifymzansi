-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.finish_posting_route_lift(p_restriction uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare x private.frontend_account_restrictions; v record;
begin
  -- The end of the lifting of a ban, after its ID ban is gone: a number released
  -- under another ban that still runs becomes free. Last, after every wait: who
  -- lifted it may still do so.
  select r.* into x from private.frontend_account_restrictions r where r.id=p_restriction and r.lifted_at is not null;
  for v in select distinct b.value from private.posting_route_blocks b where b.owner_id=x.account_id and b.kind='phone'
      and b.released_at is not null and b.lifted_at is null order by 1 loop
    perform internal.free_posting_route_phone(x.account_id,v.value);
  end loop;
  if exists(select 1 from private.posting_route_blocks b where b.restriction_id=x.id) then
    perform internal.assert_posting_route_staff(x.lifted_by,x.account_id,'account:restore'); end if;
  -- Nor may a detail it frees be their own.
  for v in select b.id from private.posting_route_blocks b where b.restriction_id=x.id and b.kind in('identity','phone') order by b.id loop
    perform internal.assert_posting_route_block_staff(x.lifted_by,v.id);
  end loop;
end;
$function$;
alter function internal.finish_posting_route_lift(uuid) owner to postgres;
revoke all on function internal.finish_posting_route_lift(uuid) from public;
