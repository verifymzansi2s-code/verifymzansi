-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.pause_posting_route_posts(p_owner uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare basis_now uuid; v record; paused integer:=0;
begin
  if internal.current_verified_identity(p_owner) is not null then return 0; end if;
  basis_now:=internal.posting_basis(p_owner);
  for v in select p.id from private.posts p left join private.frontend_post_approval_snapshots s on s.post_id=p.id
      where p.owner_id=p_owner and p.edit_of is null and p.status='live' and (basis_now is null or s.basis is distinct from basis_now)
      order by p.id for update of p loop
    update private.posts p set status='paused',status_reason='approval_changed',revision=least(p.revision,2147483646)+1 where p.id=v.id;
    update private.post_search_documents d set is_visible=false where d.post_id=v.id;
    paused:=paused+1;
  end loop;
  return paused;
end;
$function$;
alter function internal.pause_posting_route_posts(uuid) owner to postgres;
revoke all on function internal.pause_posting_route_posts(uuid) from public;
