-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.slot_payment_within_approval(p_payment uuid, p_spare interval)
 RETURNS boolean
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  -- Whether every day a slot payment would deliver now ends inside the posting
  -- route approval of the account that pays, with p_spare to spare. A new slot
  -- starts now, a renewal when the slot's last period ends. Always true for an
  -- account without such an end (internal.slot_approval_ends).
  -- With such an end, days that cannot be worked out do not fit.
  select x.ends is null or coalesce(greatest(clock_timestamp(),
        (select max(internal.slot_chain_last_end(l.renews_entitlement_id)) from private.payment_lines l
          where l.payment_id=x.id and l.status='open' and l.renews_entitlement_id is not null))
      + make_interval(days => x.days) + p_spare <= x.ends, false)
  from (select p.id, (p.snapshot->>'duration_days')::integer as days, internal.slot_approval_ends(p.owner_id) as ends
    from private.payments p where p.id=p_payment) x;
$function$;
alter function internal.slot_payment_within_approval(uuid,interval) owner to postgres;
revoke all on function internal.slot_payment_within_approval(uuid,interval) from public;
