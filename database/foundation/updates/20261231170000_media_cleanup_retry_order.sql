-- Media clean-up: a removed file is finished only when it is really gone
-- (31 December 2026). Three full bodies:
--
-- - internal.claim_media_cleanup: only the order in which files are taken
--   changes. Until now the oldest upload went first, tried before or not, so
--   files that could not be finished were taken again first on every run and
--   could hold up all others. Now files go by the time they were let go, and one
--   tried before goes an hour later for every try (at most 24). It is never
--   dropped, and later removals cannot hold up its next turn. With this the
--   website can keep a removed file queued until its cached copies are cleared.
-- - internal.mark_media_deleted: answers false while a video removed during
--   copying, or during a move after a takedown, still has that claim (at most 30
--   minutes). Its files are deleted at once as before; it stays queued, so a file
--   stored after that is deleted by a later run.
-- - internal.media_object_transition_guard: when such a copy or move ends, a
--   clean-up already under way loses its token, for the same reason.
--
-- Which files are taken, the leases, the tokens, the count of tries, the limit,
-- the result types, the owners and the grants are the same. No table, column or
-- index changes.
-- ORDER: apply first, then merge. The live website works with it unchanged: it
-- already leaves a file that is not marked deleted for a later run.
-- It refuses with 55000 unless all three functions have their reviewed bodies (or
-- this update's), so it may be run again.
-- Read-only preflight: ../preflight/20261231170000_media_cleanup_retry_order.check.sql.
-- Rollback: ../rollback/20261231170000_media_cleanup_retry_order.down.sql.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare r record; body text;
begin
  for r in select * from (values
      ('internal.claim_media_cleanup(integer)',array['dd45ba4c07c79461448f6663a5a16b1b','af3d55b6b5aa55af12cdb9a616232567']),
      ('internal.mark_media_deleted(uuid,uuid)',array['c34a29cb6652b4242891a07056ed574c','096b9fbfcd4a8d16400ba8a448309228']),
      ('internal.media_object_transition_guard()',array['b8d3afafd620d3f303ef7054bf70176b','a79ba8a6930e64c1add224a0c85287e1'])
    ) as e(signature,allowed) loop
    body:=(select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(r.signature));
    if body is null or not body=any(r.allowed) then
      raise exception 'media cleanup retry order precondition: % is not a reviewed body (%)',r.signature,coalesce(body,'absent')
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
    -- By the time a file was let go. One tried before goes an hour after its last
    -- claim for every try (at most 24), so files that keep failing cannot hold up
    -- the others, and later removals cannot hold up its next turn.
    order by coalesce(m.cleanup_lease_until + least(m.cleanup_attempt, 24) * interval '1 hour',
        greatest(m.state_changed_at, m.unlinked_at)), m.created_at limit p_limit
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
  -- A video removed while it is copied or moved: a file may still be stored, so
  -- it stays queued until that claim ends, and is then deleted once more.
  if exists(select 1 from private.media_objects where id=p_object_id and state='cleanup_required'
      and cleanup_token=p_claim_token and (withheld_move_until>statement_timestamp()
        or (copy_token is not null and copy_lease_until>statement_timestamp()))) then
    return false;
  end if;
  update private.media_objects set state = 'deleted', deleted_at = statement_timestamp()
  where id = p_object_id and state = 'cleanup_required' and cleanup_token=p_claim_token
    and cleanup_lease_until>statement_timestamp();
  if not found then raise exception 'object is not awaiting deletion' using errcode = '22023'; end if;
  return true;
end;
$function$;
revoke all on function internal.mark_media_deleted(uuid,uuid) from public;
grant execute on function internal.mark_media_deleted(uuid,uuid) to service_role;

create or replace function internal.media_object_transition_guard() returns trigger
language plpgsql set search_path = pg_catalog as $function$
begin
  -- B4: the files of posts a removed package member hands to the package's
  -- owner move with them (vm.post_owner_move, see internal.core_identity_guard).
  if (new.id, new.owner_id, new.kind, new.object_key, new.declared_bytes) is distinct from
     (old.id, old.owner_id, old.kind, old.object_key, old.declared_bytes)
     and not ((new.id, new.kind, new.object_key, new.declared_bytes)
         is not distinct from (old.id, old.kind, old.object_key, old.declared_bytes)
       and coalesce(pg_catalog.current_setting('vm.post_owner_move', true), '')
         = old.owner_id::text||':'||new.owner_id::text) then
    raise exception 'media identity is immutable' using errcode = '23514';
  end if;
  if new.state <> old.state and not (
      (old.state = 'intent' and new.state in ('ready', 'rejected', 'cleanup_required'))
      or (old.state in ('ready', 'rejected') and new.state = 'cleanup_required')
      or (old.state = 'cleanup_required' and new.state = 'deleted')) then
    raise exception 'invalid media transition % -> %', old.state, new.state using errcode = '23514';
  end if;
  if old.sha256 is not null and new.sha256 is distinct from old.sha256 then
    raise exception 'media digest is immutable' using errcode = '23514';
  end if;
  -- A video's stored length is set once (at or after completion) and kept.
  if old.duration_ms is not null and new.duration_ms is distinct from old.duration_ms then
    raise exception 'video length is immutable' using errcode = '23514';
  end if;
  -- So are its upload facts.
  if old.video_facts is not null and new.video_facts is distinct from old.video_facts then
    raise exception 'video facts are immutable' using errcode = '23514';
  end if;
  -- A copy or a move of a removed video just ended: it may have stored a file
  -- after a clean-up under way deleted it. That clean-up can no longer finish the
  -- video, so a later one deletes its files again.
  if old.state = 'cleanup_required' and new.state = 'cleanup_required'
      and ((old.copy_token is not null and new.copy_token is distinct from old.copy_token)
        or (old.withheld_move_until is not null
          and new.withheld_move_until is distinct from old.withheld_move_until)) then
    new.cleanup_token := null;
  end if;
  new.state_changed_at := case when new.state <> old.state then statement_timestamp() else old.state_changed_at end;
  return new;
end;
$function$;
revoke all on function internal.media_object_transition_guard() from public;

commit;
