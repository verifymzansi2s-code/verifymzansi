-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_identity_guard()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
begin
  if tg_op='UPDATE' then
    -- Only the release of its block by two staff members, after the approval.
    if old.corrected_at is null and new.corrected_at is not null and (to_jsonb(new)-'corrected_at')=(to_jsonb(old)-'corrected_at')
      and exists(select 1 from private.posting_route_permissions r where r.id=new.permission_id and r.ended_at is not null)
      and exists(select 1 from private.posting_route_blocks b where b.owner_id=new.owner_id and b.kind='identity'
        and b.value=new.identity_hmac and b.released_at=new.corrected_at and b.released_at>=new.recorded_at
        and b.lifted_at is null) then return new; end if;
    raise exception 'a confirmed identity cannot be changed' using errcode='23514'; end if;
  if new.corrected_at is not null or not exists(select 1 from private.posting_route_permissions r where r.id=new.permission_id and r.owner_id=new.owner_id
      and r.route='shop_visit' and r.ended_at is null) then
    raise exception 'an open shop approval of this account is required' using errcode='23514'; end if;
  -- After a ban nothing is confirmed any more: the ban could not block it. Bans
  -- are approved under this same lock.
  perform internal.lock_evidence_subject(new.owner_id);
  if not exists(select 1 from private.current_account_access a where a.id=new.owner_id) then
    raise exception 'this approval cannot be given' using errcode='PT409',detail='posting_route_not_clear'; end if;
  -- The two staff members were compared before this person was known.
  if exists(select 1 from private.posting_route_permissions r where r.id=new.permission_id and (
      exists(select 1 from private.accepted_identity_facts f where f.identity_hmac=new.identity_hmac and f.owner_id in (r.gathered_by,r.approved_by))
      or exists(select 1 from private.posting_route_identities i where i.identity_hmac=new.identity_hmac and i.corrected_at is null and i.owner_id in (r.gathered_by,r.approved_by)))) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  -- The lock of both ID acceptances, so the same person is never accepted twice.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(new.identity_hmac,2701));
  -- Again after the wait: both may still do this.
  perform internal.assert_posting_route_staff(r.gathered_by,r.owner_id,'posting_route:review'),
    internal.assert_posting_route_staff(r.approved_by,r.owner_id,'posting_route:decide')
    from private.posting_route_permissions r where r.id=new.permission_id;
  if exists(select 1 from private.posting_route_permissions r where r.id=new.permission_id
      and internal.posting_route_related(r.gathered_by,r.approved_by)) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  if internal.posting_route_identity_clash(new.owner_id,new.identity_hmac) is not null
    or exists(select 1 from private.banned_identities b where b.identity_hmac=new.identity_hmac and b.retain_until>clock_timestamp())
    or exists(select 1 from private.accepted_identity_facts f where f.revoked_at is null
      and (f.identity_hmac=new.identity_hmac)<>(f.owner_id=new.owner_id)) then
    raise exception 'this approval cannot be given' using errcode='PT409',detail='posting_route_not_clear'; end if;
  return new;
end;
$function$;
alter function internal.posting_route_identity_guard() owner to postgres;
revoke all on function internal.posting_route_identity_guard() from public;
