-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.slot_payment_refusal(p_payment uuid, p_spare interval)
 RETURNS text
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare pay private.payments; approval_ends timestamptz; days integer; slot_limit integer; too_many boolean;
begin
  -- Why a plan payment may not be sold or delivered now to an account that posts
  -- on a posting route approval, or null when it may. Always null for every other
  -- account (internal.slot_approval_ends has no answer for it).
  select * into pay from private.payments p where p.id=p_payment;
  approval_ends := internal.slot_approval_ends(pay.owner_id);
  if approval_ends is null then return null; end if;
  if approval_ends = '-infinity' then return 'ends_first'; end if;
  -- Individual slots bought directly only: no invoice, package or old plan.
  if pay.snapshot->>'category' is distinct from 'individual' or pay.snapshot->>'customer_invoice_id' is not null
    or not exists(select 1 from private.payment_lines l where l.payment_id=pay.id and l.status='open') then
    return 'not_sold';
  end if;
  days := (pay.snapshot->>'duration_days')::integer;
  -- Each line's days: a new slot starts now, a renewal when its slot's last
  -- period ends. They must end in time, days that cannot be worked out do not.
  if not coalesce((select bool_and(greatest(clock_timestamp(), internal.slot_chain_last_end(l.renews_entitlement_id))
        + make_interval(days => days) + p_spare <= approval_ends)
      from private.payment_lines l where l.payment_id=pay.id and l.status='open'), false) then
    return 'ends_first';
  end if;
  -- And at no moment of those days may more slots run than the approval's limit,
  -- counting slots bought before it.
  slot_limit := internal.individual_slot_limit(internal.slot_limit_key(pay.owner_id));
  with sold as (
    select greatest(clock_timestamp(), internal.slot_chain_last_end(l.renews_entitlement_id)) as s from private.payment_lines l
      where l.payment_id=pay.id and l.status='open'
  ), periods as (
    select x.s, x.s+make_interval(days => days) as e, true as sold from sold x
    union all
    select e.starts_at, e.ends_at, false from private.entitlements e
      where e.owner_id=pay.owner_id and e.source='retail_paid' and e.package_id is null and e.status='active'
        and e.ends_at>clock_timestamp()
  )
  select exists(select 1 from periods t
    where exists(select 1 from periods n where n.sold and t.s>=n.s and t.s<n.e)
      and (select count(*) from periods x where x.s<=t.s and x.e>t.s)>slot_limit) into too_many;
  return case when too_many then 'over_limit' end;
end;
$function$;
alter function internal.slot_payment_refusal(uuid,interval) owner to postgres;
revoke all on function internal.slot_payment_refusal(uuid,interval) from public;
