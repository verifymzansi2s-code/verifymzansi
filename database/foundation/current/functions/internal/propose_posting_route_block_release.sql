-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.propose_posting_route_block_release(p_block uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('account:restore'); note text; b private.posting_route_blocks; now_at timestamptz;
begin
  note:=internal.retention_reason(p_reason);
  select x.* into b from private.posting_route_blocks x where x.id=p_block for update;
  actor:=internal.staff_actor('account:restore'); now_at:=clock_timestamp();
  if b.id is null or b.kind='address' or b.lifted_at is not null or b.released_at is not null or b.retain_until<=now_at then
    raise exception 'block unavailable' using errcode='PT409',detail='posting_route_block_changed'; end if;
  perform internal.assert_posting_route_staff(actor,b.owner_id,'account:restore');
  if b.release_proposed_at>now_at-interval '7 days' then
    raise exception 'a release is already waiting' using errcode='PT409',detail='posting_route_block_changed'; end if;
  update private.posting_route_blocks set release_proposed_by=actor,release_proposed_at=now_at,release_reason=note where id=b.id;
  return jsonb_build_object('block_id',b.id,'status','proposed','proposed_at',now_at);
end;
$function$;
alter function internal.propose_posting_route_block_release(uuid,text) owner to postgres;
revoke all on function internal.propose_posting_route_block_release(uuid,text) from public;
