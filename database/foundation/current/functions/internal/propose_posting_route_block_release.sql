-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.propose_posting_route_block_release(p_block uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('account:restore'); note text; subject uuid; b private.posting_route_blocks; now_at timestamptz;
begin
  note:=internal.posting_route_reason(p_reason);
  -- The account first, as the lifting of a ban does.
  select x.owner_id into subject from private.posting_route_blocks x where x.id=p_block;
  if subject is not null then perform internal.lock_evidence_subject(subject); end if;
  select x.* into b from private.posting_route_blocks x where x.id=p_block for update;
  actor:=internal.staff_actor('account:restore'); now_at:=clock_timestamp();
  if b.id is null or b.kind in ('address','email_domain') or b.lifted_at is not null or b.released_at is not null or b.retain_until<=now_at then
    raise exception 'block unavailable' using errcode='PT409',detail='posting_route_block_changed'; end if;
  perform internal.assert_posting_route_block_staff(actor,b.id);
  -- A wrongly confirmed person: end that approval first.
  if b.kind='identity' and exists(select 1 from private.posting_route_identities i join private.posting_route_permissions r on r.id=i.permission_id
      where i.owner_id=b.owner_id and i.identity_hmac=b.value and r.ended_at is null) then
    raise exception 'end the approval first' using errcode='PT409',detail='posting_route_block_changed'; end if;
  if b.release_proposed_at>now_at-interval '7 days' then
    raise exception 'a release is already waiting' using errcode='PT409',detail='posting_route_block_changed'; end if;
  update private.posting_route_blocks set release_proposed_by=actor,release_proposed_at=now_at,release_reason=note where id=b.id;
  insert into private.posting_route_proposal_events(kind,target_id,owner_id,event,actor_id,reason,created_at) values('block_release',b.id,b.owner_id,'proposed',actor,note,now_at);
  return jsonb_build_object('block_id',b.id,'status','proposed','proposed_at',now_at);
end;
$function$;
alter function internal.propose_posting_route_block_release(uuid,text) owner to postgres;
revoke all on function internal.propose_posting_route_block_release(uuid,text) from public;
