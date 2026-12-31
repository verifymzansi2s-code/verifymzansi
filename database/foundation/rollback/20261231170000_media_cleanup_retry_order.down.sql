-- Reviewed rollback for updates/20261231170000_media_cleanup_retry_order.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so; prefer a forward fix. First go back to a website
-- version that does not keep files in the queue when a cache clear fails:
-- without the update such files would be taken first on every run.
-- It refuses (55000) unless the function has the update's body, and restores
-- the earlier body byte for byte. No data changes.
begin;
set local lock_timeout='5s';

do $$
declare body text;
begin
  body:=(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure('internal.claim_media_cleanup(integer)'));
  if body is null or not body=any(array['726bd3440a33ac834466fce64b38fea1']) then
    raise exception 'media cleanup retry order rollback precondition: internal.claim_media_cleanup(integer) is not the update''s body (%)',coalesce(body,'absent')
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
    order by m.created_at limit p_limit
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
