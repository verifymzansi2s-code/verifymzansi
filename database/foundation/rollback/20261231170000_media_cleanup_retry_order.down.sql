-- Reviewed rollback for updates/20261231170000_media_cleanup_retry_order.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so; prefer a forward fix. First go back to a website
-- version that does not keep files in the queue when a cache clear fails:
-- without the update such files would be taken first on every run. That earlier
-- website also records waiting files as deleted when a clear fails, so first
-- let the queue drain, or clear the whole media cache by hand.
-- It refuses (55000) unless both functions have the update's bodies, and
-- restores the earlier bodies byte for byte. No data changes.
begin;
set local lock_timeout='5s';

do $$
declare r record; body text;
begin
  for r in select * from (values
      ('internal.claim_media_cleanup(integer)',array['af3d55b6b5aa55af12cdb9a616232567']),
      ('internal.mark_media_deleted(uuid,uuid)',array['e0f02147f14d0abb23a1c5fc18ba5ea1'])
    ) as e(signature,allowed) loop
    body:=(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(r.signature));
    if body is null or not body=any(r.allowed) then
      raise exception 'media cleanup retry order rollback precondition: % is not the update''s body (%)',r.signature,coalesce(body,'absent')
        using errcode='55000';
    end if;
  end loop;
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

create or replace function internal.mark_media_deleted(p_object_id uuid, p_claim_token uuid) returns boolean
language plpgsql security definer set search_path = pg_catalog as $function$
begin
  if p_claim_token is null then raise exception 'cleanup claim token required' using errcode='22023'; end if;
  if exists(select 1 from private.media_objects where id=p_object_id and state='deleted' and cleanup_token=p_claim_token) then return true; end if;
  update private.media_objects set state = 'deleted', deleted_at = statement_timestamp()
  where id = p_object_id and state = 'cleanup_required' and cleanup_token=p_claim_token
    and cleanup_lease_until>statement_timestamp();
  if not found then raise exception 'object is not awaiting deletion' using errcode = '22023'; end if;
  return true;
end;
$function$;
revoke all on function internal.mark_media_deleted(uuid,uuid) from public;
grant execute on function internal.mark_media_deleted(uuid,uuid) to service_role;

commit;
