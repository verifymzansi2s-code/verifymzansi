-- Media clean-up: a removal that keeps failing goes behind the others
-- (31 December 2026).
--
-- - internal.claim_media_cleanup (full body): only the order in which files are
--   taken changes. Until now the oldest file went first, tried before or not, so
--   files that could not be finished were taken again first on every run and
--   could hold up all others. Now a file tried before moves back an hour for
--   every try (at most 24). It is never dropped, and its turn still comes.
--   With this the website can keep a removed file in the queue until its cached
--   copies are cleared.
--
-- Which files are taken, the 5-minute lease, the token, the count of tries, the
-- limit, the result fields, the owner and the grants are the same. No table,
-- column or index changes.
-- ORDER: apply first, then merge. The live website works with it unchanged.
-- It refuses with 55000 unless the function has its reviewed body (or this
-- update's), so it may be run again.
-- Read-only preflight: ../preflight/20261231170000_media_cleanup_retry_order.check.sql.
-- Rollback: ../rollback/20261231170000_media_cleanup_retry_order.down.sql.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare body text;
begin
  body:=(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure('internal.claim_media_cleanup(integer)'));
  if body is null or not body=any(array['dd45ba4c07c79461448f6663a5a16b1b','726bd3440a33ac834466fce64b38fea1']) then
    raise exception 'media cleanup retry order precondition: internal.claim_media_cleanup(integer) is not a reviewed body (%)',coalesce(body,'absent')
      using errcode='55000';
  end if;
end$$;

create or replace function internal.claim_media_cleanup(p_limit integer) returns jsonb
language plpgsql security definer set search_path = pg_catalog as $function$
declare rows jsonb := '[]'::jsonb; obj private.media_objects; token uuid;
begin
  if p_limit is null or p_limit not between 1 and 500 then raise exception 'limit 1 to 500' using errcode = '22023'; end if;
  for obj in
    select m.* from private.media_objects m
    where (m.state = 'intent' and m.created_at < statement_timestamp() - interval '1 hour')
       or m.state = 'rejected'
       or (m.state = 'ready' and coalesce(greatest(m.created_at, m.unlinked_at), m.created_at)
             < statement_timestamp() - interval '24 hours'
           and not internal.media_object_in_use(m.id))
       or (m.state = 'cleanup_required' and coalesce(m.cleanup_lease_until,'-infinity'::timestamptz) <= statement_timestamp())
    -- A removal never tried goes by its upload time. One tried before goes an hour
    -- later for every try (at most 24), so files that keep failing cannot hold
    -- up the others, and their turn still comes.
    order by coalesce(m.cleanup_lease_until + least(m.cleanup_attempt, 24) * interval '1 hour', m.created_at),
      m.created_at limit p_limit
    for update skip locked
  loop
    -- A separate statement sees links committed before this object lock was acquired.
    if internal.media_object_in_use(obj.id) then continue; end if;
    token := pg_catalog.gen_random_uuid();
    update private.media_objects set state='cleanup_required',cleanup_token=token,
      cleanup_lease_until=statement_timestamp()+interval '5 minutes',cleanup_attempt=cleanup_attempt+1
      where id=obj.id;
    rows := rows || jsonb_build_array(jsonb_build_object('object_id',obj.id,'object_key',obj.object_key,
      'claim_token',token,'lease_until',statement_timestamp()+interval '5 minutes'));
  end loop;
  return rows;
end;
$function$;
revoke all on function internal.claim_media_cleanup(integer) from public;
grant execute on function internal.claim_media_cleanup(integer) to service_role;

commit;
