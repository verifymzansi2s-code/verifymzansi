-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.review_posting_route_block_release(p_block uuid, p_proposed_at timestamp with time zone, p_approve boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('account:restore'); subject uuid; b private.posting_route_blocks; now_at timestamptz;
begin
  if p_approve is null then raise exception 'decision required' using errcode='22023'; end if;
  -- The account first, as the lifting of a ban does.
  select x.owner_id into subject from private.posting_route_blocks x where x.id=p_block;
  if subject is not null then perform internal.lock_evidence_subject(subject); end if;
  select x.* into b from private.posting_route_blocks x where x.id=p_block for update;
  if b.kind='phone' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('phone-release:'||b.value,2702));
  elsif b.kind='identity' then
    perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(b.value,2701)); end if;
  actor:=internal.staff_actor('account:restore'); now_at:=clock_timestamp();
  if b.id is null or b.lifted_at is not null or b.released_at is not null or b.retain_until<=now_at
    or b.release_proposed_at is distinct from p_proposed_at or b.release_proposed_at is null
    or b.release_proposed_at<=now_at-interval '7 days' then
    raise exception 'release request expired or changed' using errcode='PT409',detail='posting_route_block_changed'; end if;
  perform internal.assert_posting_route_block_staff(actor,b.id);
  if not p_approve then
    update private.posting_route_blocks set release_proposed_by=null,release_proposed_at=null,release_reason=null where id=b.id;
    insert into private.posting_route_proposal_events(kind,target_id,owner_id,event,actor_id,created_at) values('block_release',b.id,b.owner_id,'rejected',actor,now_at);
    return jsonb_build_object('block_id',b.id,'status','rejected');
  end if;
  -- Two different people, and the first one may still do this.
  if b.release_proposed_by is null or internal.posting_route_related(actor,b.release_proposed_by) then
    raise exception 'another staff member must do this' using errcode='42501',detail='posting_route_staff_not_allowed'; end if;
  perform internal.assert_posting_route_block_staff(b.release_proposed_by,b.id);
  -- A wrongly confirmed person: end that approval first.
  if b.kind='identity' and exists(select 1 from private.posting_route_identities i join private.posting_route_permissions r on r.id=i.permission_id
      where i.owner_id=b.owner_id and i.identity_hmac=b.value and r.ended_at is null) then
    raise exception 'end the approval first' using errcode='PT409',detail='posting_route_block_changed'; end if;
  update private.posting_route_blocks set released_by=actor,released_at=now_at where id=b.id;
  if b.kind='phone' then perform internal.free_posting_route_phone(b.owner_id,b.value); end if;
  -- The ban stands, so the person was wrong: that link counts nowhere any more.
  if b.kind='identity' then
    update private.posting_route_identities i set corrected_at=now_at
      where i.owner_id=b.owner_id and i.identity_hmac=b.value and i.corrected_at is null;
    -- Nor does the shop visit it came from: a later ban may not use it again.
    update private.posting_route_cases c set identity_hmac=null where c.owner_id=b.owner_id and c.identity_hmac=b.value; end if;
  return jsonb_build_object('block_id',b.id,'status','released','still_blocked',
    internal.posting_route_blocked(b.kind,b.value) or (b.kind='phone' and internal.phone_number_banned(b.value))
      or (b.kind='identity' and exists(select 1 from private.banned_identities x where x.identity_hmac=b.value and x.retain_until>now_at)));
end;
$function$;
alter function internal.review_posting_route_block_release(uuid,timestamp with time zone,boolean) owner to postgres;
revoke all on function internal.review_posting_route_block_release(uuid,timestamp with time zone,boolean) from public;
