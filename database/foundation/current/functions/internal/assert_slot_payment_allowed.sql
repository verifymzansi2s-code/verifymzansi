-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.assert_slot_payment_allowed(p_payment uuid, p_spare interval, p_open_orders boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare refusal text := internal.slot_payment_refusal(p_payment, p_spare, p_open_orders);
begin
  if refusal = 'ends_first' then
    raise exception 'the approval to post does not cover these days' using errcode='PT409', detail='posting_approval_ends_first';
  elsif refusal = 'over_limit' then
    raise exception 'more slots at a time than the approval to post allows' using errcode='PT429', detail='posting_approval_limit';
  elsif refusal is not null then
    raise exception 'the approval to post does not cover this kind of order' using errcode='PT409',
      detail='posting_approval_other_order';
  end if;
end;
$function$;
alter function internal.assert_slot_payment_allowed(uuid,interval,boolean) owner to postgres;
revoke all on function internal.assert_slot_payment_allowed(uuid,interval,boolean) from public;
