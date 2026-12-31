-- Posting routes, slots and payment (31 December 2026): an account with a
-- running approval on an open posting route may buy and renew slots, within a
-- limit of its own and never beyond the end of its approval. Both routes stay
-- off and no other setting can be stored, so nobody's slots, limits, prices or
-- payments change.
--
-- Three new internal functions, without any grant:
-- 1. internal.slot_limit_key(owner): what an account's Individual slots are
--    counted under: its accepted ID review, else its route approval, else the
--    last ID review it had. internal.individual_slot_identity is unchanged.
-- 2. internal.slot_approval_ends(owner): until when days may be sold. Empty (no
--    end) for an accepted ID review and for an account without any approval.
-- 3. internal.slot_payment_within_approval(payment, spare): whether the days a
--    payment would deliver now fit in that.
-- Ten replaced bodies; no table, command, argument, result field or grant
-- changes.
-- 4. internal.individual_slot_limit: 1 slot for a shop approval, 5 for a
--    company; the 4 and the raised limits of ID reviews are as before.
-- 5. internal.start_slot_checkout and internal.start_slot_renewal_checkout: an
--    ID review or a running approval, and only days inside that approval
--    (PT409 posting_approval_ends_first).
-- 6. internal.claim_checkout_request: the same check before Ozow's page opens.
-- 7. internal.apply_provider_event: money for days the approval no longer covers
--    is recorded and goes to reconciliation, as for every payment that cannot
--    be delivered. internal.activate_staff_paid_payment refuses to deliver it.
-- 8. internal.get_my_slots and internal.get_my_slots_v2: the same key, limit and
--    end; "verified" says whether the member may buy.
-- 9. internal.get_my_intro_trial and
--    internal.get_my_frontend_posting_allowance_v2: no free week is shown to an
--    account that has only a route approval (no command would give it one).
-- Packages, invoices, free credits and raised limits still need an accepted ID
-- review.
--
-- ORDER: after 20261231002500_posting_route_gate.sql; apply first, then merge.
-- The live website works with it unchanged.
-- It refuses with 55000 unless the ten functions all have their reviewed bodies
-- and the new ones are absent (or all are this update's own), and the functions
-- it relies on are the reviewed ones, each with the reviewed owner, security
-- mode, volatility, search path and grants. The first run also needs both checks
-- that allow only "off". So it may be run again, but never over a later change.
-- Read-only preflight: ../preflight/20261231141500_posting_route_slots.check.sql.
-- Rollback: ../rollback/20261231141500_posting_route_slots.down.sql.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare fn record; body text; replaced integer:=0; own integer:=0; present integer;
begin
  -- Hold the functions until the end: this rewrites each one's catalogue row
  -- with the setting it already has, so another transaction that replaces one of
  -- them waits or stops, and what is checked below is what is replaced.
  for fn in select to_regprocedure(v.signature) as signature from (values
      ('internal.individual_slot_limit(text)'),
      ('internal.start_slot_checkout(uuid,integer,bigint,boolean)'),
      ('internal.start_slot_renewal_checkout(uuid[],uuid,bigint,boolean)'),
      ('internal.claim_checkout_request(uuid,uuid)'),
      ('internal.apply_provider_event(jsonb)'),
      ('internal.activate_staff_paid_payment(uuid,text)'),
      ('internal.get_my_slots()'),
      ('internal.get_my_slots_v2()'),
      ('internal.get_my_frontend_posting_allowance_v2(text)'),
      ('internal.get_my_intro_trial()'),
      ('internal.slot_limit_key(uuid)'),
      ('internal.slot_approval_ends(uuid)'),
      ('internal.slot_payment_within_approval(uuid,interval)')
    ) v(signature) where to_regprocedure(v.signature) is not null loop
    if (select p.proisstrict from pg_proc p where p.oid=fn.signature) then
      raise exception 'posting route slots precondition: the settings or grants of % were changed',fn.signature using errcode='55000';
    end if;
    execute format('alter function %s called on null input',fn.signature);
  end loop;
  for fn in select * from (values
      ('internal.individual_slot_limit(text)','90ecd5c02572cc9831468458f3ae0e2d','5aeed8d49288da50d83bfa6c01a0f529',false,'','s'),
      ('internal.start_slot_checkout(uuid,integer,bigint,boolean)','c8035d1400d4786ded224cbfda9b0864','6e02b9d9cd768379bce6872c698c25ad',true,'authenticated','v'),
      ('internal.start_slot_renewal_checkout(uuid[],uuid,bigint,boolean)','4c9ceef45be61e47ec685d82e8392c96','623f76a6138f11dc1a24b9b3dae9d2cd',true,'authenticated','v'),
      ('internal.claim_checkout_request(uuid,uuid)','d4888cb474ab79f2743c63d5adb52912','8539d43377b74b80450ed8d98dbe37ec',true,'service_role','v'),
      ('internal.apply_provider_event(jsonb)','db7c1a08b3373651082bbad3162787e2','8c49e0364225fc1a2ca7351042750607',true,'service_role','v'),
      ('internal.activate_staff_paid_payment(uuid,text)','d72247d95bd24c8bb67c0f6758378e0e','8fcd9fb167f3c9fedf6c47219d32ae64',true,'authenticated','v'),
      ('internal.get_my_slots()','6e3a3149cf2576ae2d66ab085cc8da58','be3f22e7b6b6d201235a3cec14b35995',true,'authenticated','v'),
      ('internal.get_my_slots_v2()','ccd8613df13112af02b3d062cc0ea486','fb1a03e9a826f57939344818f8f9a7dd',true,'authenticated','v'),
      ('internal.get_my_frontend_posting_allowance_v2(text)','76cb38d3421bb1910b1cd40a2d85082c','6561f5e8d4424b188e2fd5c0fe1cb6c7',true,'authenticated','v'),
      ('internal.get_my_intro_trial()','150c9920805cf4d9abbf992e7c1260ee','4a373ec1ae1640d12443df08e9b19dbd',true,'authenticated','v'),
      ('internal.current_verified_identity(uuid)','21ddcbe302db51a56431583aedae6957',null,false,'','v'),
      ('internal.posting_permission_key(uuid,uuid)','ee441ba79668a66eaae5900c597001d9',null,false,'','v'),
      ('internal.individual_slot_identity(uuid)','4e4552c83cb629e96f1300060eeff16b',null,false,'','s'),
      ('internal.slot_chain_last_end(uuid)','b1751aee92ddb5d65ed0c95a0bc1b8ea',null,false,'','s')
    ) v(signature,reviewed,applied,definer,member,volatility) loop
    select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p where p.oid=to_regprocedure(fn.signature);
    if body is null or (body<>fn.reviewed and body is distinct from fn.applied) then
      raise exception 'posting route slots precondition: % is not the reviewed body (%)',fn.signature,coalesce(body,'missing')
        using errcode='55000';
    end if;
    if fn.applied is not null then
      replaced:=replaced+1;
      own:=own+(body=fn.applied)::integer;
    end if;
    -- "create or replace" and the grants below would put these back silently.
    if not exists(select 1 from pg_proc p where p.oid=to_regprocedure(fn.signature)
        and pg_get_userbyid(p.proowner)='postgres' and p.prosecdef=fn.definer and not p.proisstrict
        and p.provolatile=fn.volatility::"char" and p.proconfig=array['search_path=pg_catalog'])
      or exists(select 1 from (values('anon'),('authenticated'),('service_role')) r(role)
        where has_function_privilege(r.role,to_regprocedure(fn.signature),'execute') <> (fn.member=r.role)
          or has_function_privilege(r.role,to_regprocedure(fn.signature),'execute with grant option')) then
      raise exception 'posting route slots precondition: the settings or grants of % were changed',fn.signature
        using errcode='55000';
    end if;
  end loop;
  select count(*) into present from (values
      ('internal.slot_limit_key(uuid)','1c6f86c48a2aee77dd7a830c9edba7d2',0),
      ('internal.slot_approval_ends(uuid)','0d275aee161c90cae95ed61cdf284529',0),
      ('internal.slot_payment_within_approval(uuid,interval)','77d5c7fb6c084b17c1e81d857f1ef643',0)
    ) v(signature,applied,n) where to_regprocedure(v.signature) is not null;
  if own not in (0,replaced) or present<>(case when own=0 then 0 else 3 end) then
    raise exception 'posting route slots precondition: % of % functions have this update''s body and % of 3 new ones exist',own,replaced,present
      using errcode='55000';
  end if;
  if own>0 then
    for fn in select * from (values
      ('internal.slot_limit_key(uuid)','1c6f86c48a2aee77dd7a830c9edba7d2',false,'','v'),
      ('internal.slot_approval_ends(uuid)','0d275aee161c90cae95ed61cdf284529',false,'','v'),
      ('internal.slot_payment_within_approval(uuid,interval)','77d5c7fb6c084b17c1e81d857f1ef643',false,'','v')
      ) v(signature,applied,definer,member,volatility) loop
      if (select md5(replace(p.prosrc,E'\r\n',E'\n')) from pg_proc p where p.oid=to_regprocedure(fn.signature))
          is distinct from fn.applied then
        raise exception 'posting route slots precondition: % has another body than this update gives it',fn.signature using errcode='55000';
      end if;
      if not exists(select 1 from pg_proc p where p.oid=to_regprocedure(fn.signature)
        and pg_get_userbyid(p.proowner)='postgres' and p.prosecdef=fn.definer and not p.proisstrict
        and p.provolatile=fn.volatility::"char" and p.proconfig=array['search_path=pg_catalog'])
      or exists(select 1 from (values('anon'),('authenticated'),('service_role')) r(role)
        where has_function_privilege(r.role,to_regprocedure(fn.signature),'execute') <> (fn.member=r.role)
          or has_function_privilege(r.role,to_regprocedure(fn.signature),'execute with grant option')) then
        raise exception 'posting route slots precondition: the settings or grants of % were changed',fn.signature using errcode='55000';
      end if;
    end loop;
  elsif (select count(*) from (values
        ('private.posting_route_settings','posting_route_settings_mode_check','CHECK ((mode = ''off''::text))'),
        ('private.posting_route_mode_events','posting_route_mode_events_to_mode_check','CHECK ((to_mode = ''off''::text))')
      ) v(name,constraint_name,definition)
      join pg_constraint c on c.conrelid=to_regclass(v.name) and c.conname=v.constraint_name
        and c.convalidated and pg_get_constraintdef(c.oid)=v.definition)<>2 then
    raise exception 'posting route slots precondition: a check that allows only off was replaced' using errcode='55000';
  end if;
end$$;

CREATE OR REPLACE FUNCTION internal.slot_limit_key(p_owner uuid)
 RETURNS text
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  -- What an account's Individual slots are counted under: its accepted ID
  -- review; else its posting route approval, the open one before the last ended
  -- one; else the last ID review it had (internal.individual_slot_identity).
  select coalesce(internal.current_verified_identity(p_owner),
    (select r.route_key from private.posting_route_permissions r where r.owner_id=p_owner
      order by (r.ended_at is null) desc, r.granted_at desc, r.id desc limit 1),
    internal.individual_slot_identity(p_owner));
$function$;
alter function internal.slot_limit_key(uuid) owner to postgres;
revoke all on function internal.slot_limit_key(uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.slot_approval_ends(p_owner uuid)
 RETURNS timestamp with time zone
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  -- Until when days may be sold to an account. No answer means no end: an
  -- accepted ID review, or an account that never had a posting route approval
  -- (the ID check decides about those). An approval that does not run now, or
  -- whose route is closed, answers -infinity: nothing may be sold.
  select case when internal.current_verified_identity(p_owner) is null
      and exists(select 1 from private.posting_route_permissions r where r.owner_id=p_owner)
    then coalesce((select r.expires_at from private.posting_route_permissions r
      where r.owner_id=p_owner and r.route_key=internal.posting_permission_key(p_owner, null)), '-infinity') end;
$function$;
alter function internal.slot_approval_ends(uuid) owner to postgres;
revoke all on function internal.slot_approval_ends(uuid) from public, anon, authenticated, service_role;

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
revoke all on function internal.slot_payment_within_approval(uuid,interval) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.individual_slot_limit(p_identity text)
 RETURNS integer
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  -- The key of a posting route approval (internal.slot_limit_key) has its own
  -- limit, whatever staff raised: 1 for a shop, 5 for a company.
  select coalesce((select case r.route when 'shop_visit' then 1 else 5 end from private.posting_route_permissions r
    where r.route_key=p_identity), (select l.slot_limit from private.individual_slot_limits l
    where l.identity_hmac=p_identity and l.revoked_at is null and l.ends_at>clock_timestamp()), 4);
$function$;
alter function internal.individual_slot_limit(text) owner to postgres;
revoke all on function internal.individual_slot_limit(text) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.start_slot_checkout(p_plan_id uuid, p_slots integer, p_expected_total_cents bigint, p_cooling_off_consent boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  actor uuid := internal.price_draft_actor();
  plan private.plan_versions;
  pay private.payments;
  fingerprint text;
  counted jsonb;
  slot_limit integer;
  total bigint;
  lines integer;
  renewal boolean;
begin
  if p_plan_id is null or p_slots is null or p_slots not between 1 and 25 or p_expected_total_cents is null then
    raise exception 'slot plan, number of slots and total required' using errcode='22023';
  end if;
  if p_cooling_off_consent is distinct from true then
    raise exception 'cooling-off consent required before payment' using errcode='22023';
  end if;
  perform internal.lock_evidence_subject(actor);
  select * into plan from private.plan_versions v
    where v.id=p_plan_id and v.retired_at is null and v.is_public and internal.individual_slot_plan(v.plan_code);
  if not found then raise exception 'this slot is not on sale' using errcode='22023'; end if;
  -- An accepted ID review, or a running approval on an open posting route.
  fingerprint := internal.posting_permission_key(actor, null);
  if fingerprint is null then
    raise exception 'your ID review must be accepted before you buy a slot' using errcode='PT412';
  end if;
  -- Days are sold only up to the end of a posting route approval, with 2 hours
  -- for the payment itself.
  if clock_timestamp() + make_interval(days => plan.duration_days) + interval '2 hours'
      > internal.slot_approval_ends(actor) then
    raise exception 'your approval to post ends before this slot would'
      using errcode='PT409', detail='posting_approval_ends_first';
  end if;
  -- E3 (20261114154823): while the person's Multi-listing package runs, posts
  -- use its places; Individual slots can be bought again in its last 7 days.
  if internal.slot_package_blocks_individual(fingerprint, actor) then
    raise exception 'Individual slots cannot be bought while your Multi-listing package runs'
      using errcode='PT409', detail='package_active';
  end if;
  total := plan.price_cents * p_slots;
  -- Above the most Ozow accepts in one payment (internal.online_payment_max_cents,
  -- the one setting): the order is paid by invoice and bank transfer.
  if total > internal.online_payment_max_cents() then
    raise exception 'this order is above the online payment limit of % cents; ask for an invoice',
      internal.online_payment_max_cents() using errcode='PT413', detail='online_payment_above_limit';
  end if;
  if total <> p_expected_total_cents then
    raise exception 'the price changed; check the total again' using errcode='PT428';
  end if;
  -- One person at a time (every account of the identity), then this account.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('individual-slots:'||fingerprint, 707));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor::text, 707));
  select * into pay from private.payments p
    where p.owner_id=actor and p.status='pending' and p.plan_version_id=plan.id and p.target_post_id is null
    for update;
  if found then
    select count(*) into lines from private.payment_lines l where l.payment_id=pay.id;
    renewal := exists(select 1 from private.payment_lines l where l.payment_id=pay.id and l.renews_entitlement_id is not null);
    -- A renewal (api.start_slot_renewal_checkout) is never reused as an order
    -- of new slots: like an order of another number of slots it is continued,
    -- checked or cancelled first.
    if lines <> p_slots or renewal then
      if pay.checkout_url is not null then
        -- Open at Ozow for another order: the member continues, checks or
        -- cancels it first.
        perform internal.price_draft_actor();
        return jsonb_build_object('payment_id', pay.id, 'merchant_reference', pay.merchant_reference,
          'amount_cents', pay.amount_cents::text, 'currency', pay.currency, 'status', pay.status,
          'slots', lines, 'renewal', renewal, 'reused', true);
      elsif pay.checkout_claim_until > clock_timestamp() then
        raise exception 'checkout is being created' using errcode='PT409';
      end if;
      -- Never sent to Ozow, so it can never be paid: replaced.
      update private.payments set status='cancelled', status_changed_at=clock_timestamp() where id=pay.id;
      pay := null;
    end if;
  end if;
  counted := internal.individual_slots_counted(fingerprint, actor, pay.id);
  slot_limit := internal.individual_slot_limit(fingerprint);
  if (counted->>'held')::integer + (counted->>'pending')::integer + p_slots > slot_limit then
    raise exception 'you can hold at most % Individual slots at a time', slot_limit using errcode='PT429';
  end if;
  if pay.id is null then
    insert into private.payments (owner_id, product_kind, plan_version_id, amount_cents, currency, snapshot)
    values (actor, 'plan', plan.id, total, plan.currency, jsonb_build_object('kind', 'plan', 'category', 'individual',
        'code', plan.plan_code, 'version', plan.version, 'label', plan.label, 'area', plan.area,
        'price_cents', plan.price_cents, 'slots', p_slots, 'total_cents', total,
        'duration_days', plan.duration_days, 'slot_capacity', plan.slot_capacity,
        'activations_per_period', plan.activations_per_period, 'activation_period_days', plan.activation_period_days,
        'max_photos', plan.max_photos, 'max_videos', plan.max_videos,
        'addon_capabilities', to_jsonb(plan.addon_capabilities),
        'invoice_description', case when p_slots = 1 then plan.label else p_slots::text || ' × ' || plan.label end,
        'cooling_off_consent', jsonb_build_object('accepted_at', statement_timestamp(),
          'terms_version', (select c.version from private.posting_terms_current c where c.singleton),
          'wording', 'My slot starts now; the 7-day cooling-off does not apply because the service starts immediately')))
    returning * into pay;
    insert into private.payment_lines (payment_id, line_number, plan_version_id, amount_cents)
      select pay.id, n, plan.id, plan.price_cents from pg_catalog.generate_series(1, p_slots) n;
  end if;
  perform internal.price_draft_actor(); -- final live owner/session check after all waits
  return jsonb_build_object('payment_id', pay.id, 'merchant_reference', pay.merchant_reference,
    'amount_cents', pay.amount_cents::text, 'currency', pay.currency, 'status', pay.status,
    'slots', p_slots, 'reused', pay.created_at < statement_timestamp());
end;
$function$;
alter function internal.start_slot_checkout(uuid,integer,bigint,boolean) owner to postgres;
revoke all on function internal.start_slot_checkout(uuid,integer,bigint,boolean) from public, anon, authenticated, service_role;
grant execute on function internal.start_slot_checkout(uuid,integer,bigint,boolean) to authenticated;

CREATE OR REPLACE FUNCTION internal.start_slot_renewal_checkout(p_entitlement_ids uuid[], p_plan_id uuid, p_expected_total_cents bigint, p_cooling_off_consent boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  actor uuid := internal.price_draft_actor();
  plan private.plan_versions;
  pay private.payments;
  open_pay private.payments;
  fingerprint text;
  slots integer;
  chains uuid[];
  open_chains uuid[];
  total bigint;
  slot_limit integer;
  lines integer;
begin
  if p_entitlement_ids is null or coalesce(array_ndims(p_entitlement_ids), 0) <> 1
    or cardinality(p_entitlement_ids) not between 1 and 25 or array_position(p_entitlement_ids, null) is not null
    or p_plan_id is null or p_expected_total_cents is null then
    raise exception 'slots to renew, term and total required' using errcode='22023';
  end if;
  if p_cooling_off_consent is distinct from true then
    raise exception 'cooling-off consent required before payment' using errcode='22023';
  end if;
  slots := cardinality(p_entitlement_ids);
  perform internal.lock_evidence_subject(actor);
  select * into plan from private.plan_versions v
    where v.id=p_plan_id and v.retired_at is null and v.is_public and internal.individual_slot_plan(v.plan_code);
  if not found then raise exception 'this slot is not on sale' using errcode='22023'; end if;
  -- An accepted ID review, or a running approval on an open posting route.
  fingerprint := internal.posting_permission_key(actor, null);
  if fingerprint is null then
    raise exception 'your ID review must be accepted before you renew a slot' using errcode='PT412';
  end if;
  -- E3 (20261114154823): while the person's Multi-listing package runs, an
  -- Individual slot runs to its own end (its post then moves into a free
  -- place of the package); it can be renewed again in the package's last 7
  -- days.
  if internal.slot_package_blocks_individual(fingerprint, actor) then
    raise exception 'Individual slots cannot be renewed while your Multi-listing package runs'
      using errcode='PT409', detail='package_active';
  end if;
  -- Each id must be a period of one of this account's Individual slots that
  -- is still running; anything else (another account's slot included) reads
  -- as not found.
  if exists(select 1 from unnest(p_entitlement_ids) x(id) where not exists(
      select 1 from private.entitlements e
        join private.payment_lines l on l.id=e.payment_line_id and l.payment_id=e.payment_id
        join private.plan_versions v on v.id=l.plan_version_id
        join private.payments p on p.id=e.payment_id
      where e.id=x.id and e.owner_id=actor and e.source='retail_paid' and e.status='active' and l.status='open'
        and p.status='complete' and p.owner_id=actor and internal.individual_slot_plan(v.plan_code)
        and internal.slot_chain_held(e.id))) then
    raise exception 'slot not found' using errcode='PT404', detail='slot_unavailable';
  end if;
  select array_agg(distinct coalesce(e.slot_id, e.id) order by coalesce(e.slot_id, e.id)) into chains
    from private.entitlements e where e.id = any(p_entitlement_ids);
  if cardinality(chains) <> slots then
    raise exception 'each slot can be renewed once per order' using errcode='22023';
  end if;
  -- Renewing opens 14 days (internal.slot_renewal_window) before the slot ends.
  if exists(select 1 from unnest(p_entitlement_ids) x(id)
      where internal.slot_chain_last_end(x.id) > clock_timestamp() + internal.slot_renewal_window()) then
    raise exception 'a slot can be renewed from % before it ends', internal.slot_renewal_window()
      using errcode='PT409', detail='renewal_not_open';
  end if;
  -- Days are sold only up to the end of a posting route approval, with 2 hours
  -- for the payment itself.
  if (select greatest(clock_timestamp(), max(internal.slot_chain_last_end(x.id))) from unnest(p_entitlement_ids) x(id))
      + make_interval(days => plan.duration_days) + interval '2 hours' > internal.slot_approval_ends(actor) then
    raise exception 'your approval to post ends before the renewed slot would'
      using errcode='PT409', detail='posting_approval_ends_first';
  end if;
  total := plan.price_cents * slots;
  -- Above the most Ozow accepts in one payment: renew fewer slots at a time.
  if total > internal.online_payment_max_cents() then
    raise exception 'this renewal is above the online payment limit of % cents; renew fewer slots in one payment',
      internal.online_payment_max_cents() using errcode='PT413', detail='online_payment_above_limit';
  end if;
  if total <> p_expected_total_cents then
    raise exception 'the price changed; check the total again' using errcode='PT428';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('individual-slots:'||fingerprint, 707));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(actor::text, 707));
  -- Pending orders: a renewal of the same slots for the same term is
  -- continued. Another order for this term (one order per term can be open)
  -- or another renewal naming any of these slots is cancelled when it was
  -- never sent to Ozow, and otherwise returned (continue, check or cancel it
  -- first).
  for open_pay in select p.* from private.payments p
      where p.owner_id=actor and p.status='pending' and p.target_post_id is null
        and (p.plan_version_id = plan.id
          or exists(select 1 from private.payment_lines l where l.payment_id=p.id and l.renews_entitlement_id is not null))
      order by p.created_at, p.id for update loop
    select array_agg(distinct coalesce(t.slot_id, t.id) order by coalesce(t.slot_id, t.id)) into open_chains
      from private.payment_lines l join private.entitlements t on t.id=l.renews_entitlement_id
      where l.payment_id=open_pay.id;
    if open_pay.plan_version_id = plan.id and open_chains = chains then
      pay := open_pay;
    elsif open_pay.plan_version_id = plan.id or open_chains && chains then
      if open_pay.checkout_url is not null then
        select count(*) into lines from private.payment_lines l where l.payment_id=open_pay.id;
        perform internal.price_draft_actor();
        return jsonb_build_object('payment_id', open_pay.id, 'merchant_reference', open_pay.merchant_reference,
          'amount_cents', open_pay.amount_cents::text, 'currency', open_pay.currency, 'status', open_pay.status,
          'slots', lines, 'renewal', open_chains is not null, 'reused', true);
      elsif open_pay.checkout_claim_until > clock_timestamp() then
        raise exception 'checkout is being created' using errcode='PT409';
      end if;
      update private.payments set status='cancelled', status_changed_at=clock_timestamp() where id=open_pay.id;
    end if;
  end loop;
  slot_limit := internal.individual_slot_limit(fingerprint);
  -- Within the limit, and a staff-raised limit never carries renewals past its end.
  if not internal.individual_renewals_allowed(fingerprint, actor, pay.id, chains) then
    raise exception 'you can renew at most % Individual slots ahead, and % that start after a raised limit ends',
      slot_limit, internal.individual_slot_limit(null) using errcode='PT429';
  end if;
  if pay.id is null then
    insert into private.payments (owner_id, product_kind, plan_version_id, amount_cents, currency, snapshot)
    values (actor, 'plan', plan.id, total, plan.currency, jsonb_build_object('kind', 'plan', 'category', 'individual',
        'renewal', true, 'code', plan.plan_code, 'version', plan.version, 'label', 'Renewal: ' || plan.label,
        'area', plan.area, 'price_cents', plan.price_cents, 'slots', slots, 'total_cents', total,
        'duration_days', plan.duration_days, 'slot_capacity', plan.slot_capacity,
        'activations_per_period', plan.activations_per_period, 'activation_period_days', plan.activation_period_days,
        'max_photos', plan.max_photos, 'max_videos', plan.max_videos,
        'addon_capabilities', to_jsonb(plan.addon_capabilities),
        'invoice_description', 'Renewal: ' || case when slots = 1 then plan.label else slots::text || ' × ' || plan.label end,
        -- The start date each slot's new days were shown with (its end now).
        'renewal_starts', (select jsonb_agg(jsonb_build_object('entitlement_id', x.id,
            'starts_at', internal.slot_chain_last_end(x.id)) order by x.n)
          from unnest(p_entitlement_ids) with ordinality x(id, n)),
        'cooling_off_consent', jsonb_build_object('accepted_at', statement_timestamp(),
          'terms_version', (select c.version from private.posting_terms_current c where c.singleton),
          'wording_version', 'renewal-cooling-off-v1',
          'wording', 'My new days start on the date shown for each slot, when its current days end. If I ask to cancel before they start, I get a full refund; once they start, the 7-day cooling-off no longer applies')))
    returning * into pay;
    insert into private.payment_lines (payment_id, line_number, plan_version_id, amount_cents, renews_entitlement_id)
      select pay.id, x.n, plan.id, plan.price_cents, x.id
      from unnest(p_entitlement_ids) with ordinality x(id, n);
  end if;
  perform internal.price_draft_actor(); -- final live owner/session check after all waits
  return jsonb_build_object('payment_id', pay.id, 'merchant_reference', pay.merchant_reference,
    'amount_cents', pay.amount_cents::text, 'currency', pay.currency, 'status', pay.status,
    'slots', slots, 'renewal', true, 'reused', pay.created_at < statement_timestamp());
end;
$function$;
alter function internal.start_slot_renewal_checkout(uuid[],uuid,bigint,boolean) owner to postgres;
revoke all on function internal.start_slot_renewal_checkout(uuid[],uuid,bigint,boolean) from public, anon, authenticated, service_role;
grant execute on function internal.start_slot_renewal_checkout(uuid[],uuid,bigint,boolean) to authenticated;

CREATE OR REPLACE FUNCTION internal.claim_checkout_request(p_payment_id uuid, p_owner_id uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare pay private.payments;
begin
  perform internal.payment_invoice_config();
  select * into pay from private.payments where id=p_payment_id and owner_id=p_owner_id for update;
  if not found or pay.status<>'pending' or not exists(select 1 from private.current_account_access a where a.id=p_owner_id) then
    raise exception 'pending checkout unavailable' using errcode='PT409'; end if;
  if pay.checkout_url is null and pay.checkout_claim_until>clock_timestamp() then
    raise exception 'checkout is being created' using errcode='PT409'; end if;
  -- A Multi-listing package (20261114154823) reaches Ozow only while packages
  -- are on sale and the member's ID review is still accepted; and
  -- (20261119151152) never while the account has a package that has not
  -- ended, or a package invoice that is unpaid and that this payment is not
  -- an attempt of: a checkout started before that invoice was paid by bank
  -- transfer could otherwise be paid beside the package. The checks run under
  -- the account's package lock, which a bank transfer's confirmation, Pay now
  -- and a package delivery hold while they work, taken without waiting (this
  -- already holds the payment, which a delivery locks before that lock): while
  -- one of them runs, the member is asked to try again in a moment. These
  -- three apply only to a payment not sent to Ozow yet: one already open there
  -- keeps the member's choice to continue, check or cancel it.
  if exists(select 1 from private.plan_versions v where v.id=pay.plan_version_id
      and internal.slot_package_plan(v.plan_code)) then
    if pay.checkout_url is null and not pg_catalog.pg_try_advisory_xact_lock(
        pg_catalog.hashtextextended('slot-package:'||pay.owner_id::text, 707)) then
      raise exception 'your package is being updated; try again in a moment' using errcode='PT409', detail='package_busy';
    end if;
    if not internal.slot_packages_on_sale() then
      raise exception 'Multi-listing packages are not on sale' using errcode='PT403', detail='packages_not_on_sale';
    end if;
    if internal.current_verified_identity(pay.owner_id) is null then
      raise exception 'your ID review must be accepted before you buy a package' using errcode='PT412';
    end if;
    if pay.snapshot->>'category' = 'slot_package_add' then
      -- Slots added part-way (20261120045404): sent only for the running
      -- package they were priced for, with room. An online order holds its
      -- price 30 minutes and needs 7 or more whole days left; an invoice's
      -- Pay now keeps the invoice's price.
      if pay.checkout_url is null then
        if not internal.slot_package_add_ok(pay.owner_id, (pay.snapshot->>'package_id')::uuid,
            (pay.snapshot->>'slot_capacity')::integer) then
          raise exception 'the package these slots were for has ended' using errcode='PT409', detail='package_ended';
        end if;
        if pay.snapshot->>'customer_invoice_id' is null then
          if pay.created_at <= clock_timestamp() - interval '30 minutes' then
            raise exception 'the price of these slots was held for 30 minutes; start again'
              using errcode='PT409', detail='package_add_price_expired';
          end if;
          if coalesce((select q.days_left from internal.slot_package_add_quote(pay.owner_id) q), 0) < 7 then
            raise exception 'slots can be added while 7 or more days of the package are left'
              using errcode='PT409', detail='package_add_too_late';
          end if;
        end if;
      end if;
    elsif pay.snapshot->>'category' = 'slot_package_renewal' then
      -- The next term of a running package (B4): sent only while that package
      -- can still be renewed; the price holds 30 minutes.
      if pay.checkout_url is null then
        if not internal.slot_package_renewal_ok(pay.owner_id, (pay.snapshot->>'package_id')::uuid,
            (pay.snapshot->>'slot_capacity')::integer) then
          raise exception 'this package can no longer be renewed' using errcode='PT409', detail='package_renewal_closed';
        end if;
        if pay.created_at <= clock_timestamp() - interval '30 minutes' then
          raise exception 'the price of this renewal was held for 30 minutes; start again'
            using errcode='PT409', detail='package_add_price_expired';
        end if;
      end if;
    elsif pay.checkout_url is null and internal.slot_package_open(pay.owner_id) then
      raise exception 'this account already has a Multi-listing package' using errcode='PT409', detail='package_active';
    end if;
    -- (20261120045404: an added-slots invoice of an ended package blocks nothing.)
    if pay.checkout_url is null and internal.package_invoice_blocking(pay.owner_id, pay.id) is not null then
      raise exception 'your package invoice is not paid yet; pay it, or ask us to cancel it first'
        using errcode='PT409', detail='package_invoice_unpaid';
    end if;
  end if;
  -- An account that posts on a posting route approval pays only for days that
  -- approval still covers, also when Ozow's page is already open: the payment
  -- could not be delivered. An accepted ID review sets no end.
  if pay.product_kind='plan' and not internal.slot_payment_within_approval(pay.id,
      case when pay.checkout_url is null then interval '2 hours' else interval '0' end) then
    raise exception 'your approval to post ends before this slot would'
      using errcode='PT409', detail='posting_approval_ends_first';
  end if;
  -- Final guard (20261117082020): a new Ozow request is never created above
  -- the most Ozow accepts in one payment; every checkout refuses first.
  if pay.checkout_url is null and pay.amount_cents > internal.online_payment_max_cents() then
    raise exception 'this payment is above the online payment limit of % cents', internal.online_payment_max_cents()
      using errcode='PT413', detail='online_payment_above_limit';
  end if;
  if pay.checkout_url is null then
    -- No request is attached, so every earlier attempt ended before Ozow's
    -- page reached the member. Each attempt gets a fresh 30-minute window;
    -- after an earlier lease, also a new idempotency key (Ozow must not see a
    -- key it already answered with another expiry).
    update private.payments set checkout_claim_token=pg_catalog.gen_random_uuid(),
      checkout_claim_until=clock_timestamp()+interval '2 minutes',
      checkout_expires_at=clock_timestamp()+interval '30 minutes',
      provider_idempotency_key=case when checkout_claim_token is null then provider_idempotency_key
        else pg_catalog.gen_random_uuid() end
      where id=pay.id returning * into pay;
  end if;
  return internal.billing_payment_dto(pay)||jsonb_build_object('claim_token',pay.checkout_claim_token,
    'idempotency_key',pay.provider_idempotency_key,'correlation_id',pay.provider_correlation_id);
end;
$function$;
alter function internal.claim_checkout_request(uuid,uuid) owner to postgres;
revoke all on function internal.claim_checkout_request(uuid,uuid) from public, anon, authenticated, service_role;
grant execute on function internal.claim_checkout_request(uuid,uuid) to service_role;

CREATE OR REPLACE FUNCTION internal.apply_provider_event(p_event jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare
  ev jsonb := p_event;
  pay private.payments;
  snap jsonb;
  outcome text;
  window_start timestamptz;
  vat bigint;
  payment_owner uuid;
  prior private.provider_events;
  target private.posts;
  fulfillable boolean;
  line_count integer := 0;
  fingerprint text;
  renewing uuid[];
begin
  if jsonb_typeof(ev) <> 'object' or not (array(select jsonb_object_keys(ev)) <@ array['payload_sha256',
      'merchant_reference', 'provider_request_id', 'provider_transaction_id', 'status', 'amount_cents', 'currency'])
    or ev->>'payload_sha256' !~ '^[a-f0-9]{64}$' or jsonb_typeof(ev->'amount_cents') <> 'number'
    or ev->>'status' not in ('complete', 'cancelled', 'error', 'abandoned', 'pending')
    or nullif(ev->>'merchant_reference', '') is null or nullif(ev->>'provider_request_id', '') is null then
    raise exception 'invalid provider event' using errcode = '22023';
  end if;
  -- Serialize identical payloads, including unknown references. Then acquire
  -- the immutable owner's fence before any payment/post row lock.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('provider_event:'||(ev->>'payload_sha256'),707));
  select * into prior from private.provider_events e where e.provider='ozow' and e.payload_sha256=ev->>'payload_sha256';
  if found then
    return jsonb_build_object('outcome','duplicate_event','original_outcome',prior.outcome,'payment_id',prior.payment_id);
  end if;
  select p.owner_id into payment_owner from private.payments p where p.merchant_reference=ev->>'merchant_reference';
  if payment_owner is not null then perform internal.lock_evidence_subject(payment_owner); end if;
  select * into pay from private.payments p where p.merchant_reference = ev->>'merchant_reference' for update;
  if not found then
    outcome := 'unknown_reference';
  elsif pay.provider_request_id is distinct from ev->>'provider_request_id' then
    outcome := 'request_mismatch';
  elsif (ev->>'amount_cents')::bigint is distinct from pay.amount_cents or ev->>'currency' is distinct from pay.currency then
    outcome := 'amount_mismatch';
  elsif pay.status = 'complete' then
    outcome := case when ev->>'status' <> 'complete' then 'late_status_ignored'
      when pay.provider_transaction_id = ev->>'provider_transaction_id' then 'already_complete'
      else 'conflicting_transaction' end;
  elsif pay.status in ('refunded', 'chargeback') then
    outcome := 'reversed_ignored';
  elsif ev->>'status' <> 'complete' then
    -- A late failure never undoes a completion; a pending payment records the final state.
    if pay.status = 'pending' and ev->>'status' in ('cancelled', 'error', 'abandoned') then
      update private.payments set status = case ev->>'status' when 'cancelled' then 'cancelled' else 'failed' end,
        status_changed_at = statement_timestamp() where id = pay.id;
      outcome := 'not_paid';
    else
      outcome := 'no_change';
    end if;
  elsif nullif(ev->>'provider_transaction_id', '') is null then
    outcome := 'missing_transaction';
  elsif exists (select 1 from private.payments p where p.provider_transaction_id = ev->>'provider_transaction_id') then
    outcome := 'transaction_reused';
  else
    -- Failed/expired checkouts may still fulfill on verified late payment.
    -- Explicit cancellation never reactivates benefits: retain receipt and
    -- route it to reconciliation, independently of current target eligibility.
    snap := pay.snapshot;
    -- An invoice attempt whose invoice another payment already paid (or that
    -- was voided) is kept but not delivered: staff refund it.
    fulfillable := pay.status<>'cancelled'
      and exists(select 1 from private.current_account_access u where u.id=pay.owner_id)
      and not internal.customer_invoice_settled_elsewhere(pay.id);
    if pay.product_kind='addon' then
      select * into target from private.posts p where p.id=pay.target_post_id for update;
      fulfillable := fulfillable and found and target.owner_id=pay.owner_id
        and target.owner_id::text=snap->>'target_owner_id'
        and target.kind=snap->>'target_kind' and target.area=snap->>'target_area'
        and (snap->>'addon'='urgent' or target.kind='event')
        and target.published_at<=clock_timestamp() and target.visible_until>clock_timestamp()
        and exists(select 1 from private.public_eligible_posts p where p.id=target.id)
        and exists(select 1 from internal.post_funding(target.id) f where f.funded_until>clock_timestamp());
      if fulfillable then
        fulfillable:=coalesce((snap->'addon_capabilities') ? (snap->>'addon'),false)
          and internal.addon_purchase_entitlement(pay.owner_id,target.id,snap->>'addon') is not null;
      end if;
    else
      select count(*) into line_count from private.payment_lines l where l.payment_id = pay.id and l.status = 'open';
      if line_count > 0 and fulfillable and exists(select 1 from private.plan_versions v
          where v.id = pay.plan_version_id and internal.slot_package_plan(v.plan_code)) then
        -- A Multi-listing package (20261114154823): one package per account at
        -- a time, only while packages are on sale and the member's ID review
        -- is still accepted. Otherwise the money goes to reconciliation:
        -- staff refund it (or activate it once it can be delivered).
        perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('slot-package:'||pay.owner_id::text, 707));
        if snap->>'category' = 'slot_package_add' then
          -- Slots added part-way (P4b): only to the package they were bought
          -- for while it still runs and has room; otherwise reconciliation,
          -- and staff refund it in full.
          fulfillable := internal.slot_package_add_ok(pay.owner_id, (snap->>'package_id')::uuid,
            (select l.slot_count from private.payment_lines l where l.payment_id = pay.id and l.line_number = 1));
        elsif snap->>'category' = 'slot_package_renewal' then
          -- The next term of a package (B4): only while the package it renews
          -- can still be renewed; otherwise reconciliation, and staff refund
          -- it in full.
          fulfillable := internal.slot_package_renewal_ok(pay.owner_id, (snap->>'package_id')::uuid,
            (select l.slot_count from private.payment_lines l where l.payment_id = pay.id and l.line_number = 1));
        else
          fulfillable := not internal.slot_package_open(pay.owner_id) and internal.slot_packages_on_sale()
            and internal.current_verified_identity(pay.owner_id) is not null;
        end if;
      elsif line_count > 0 and fulfillable then
        -- Slots are delivered only within the person's limit (every account
        -- of the identity, each slot once); otherwise the money goes to
        -- reconciliation. A renewal of a held slot adds no slot (so it is
        -- delivered even to a person now over their limit), but the slots
        -- renewed ahead stay within the limit.
        fingerprint := internal.slot_limit_key(pay.owner_id);
        if fingerprint is not null then
          perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('individual-slots:'||fingerprint, 707));
        end if;
        renewing := internal.slot_lines_renewing(pay.id);
        fulfillable := (internal.slot_lines_adding(pay.id) = 0
            or (internal.individual_slots_counted(fingerprint, pay.owner_id, pay.id)->>'held')::integer
              + internal.slot_lines_adding(pay.id) <= internal.individual_slot_limit(fingerprint))
          and (cardinality(renewing) = 0
            or internal.individual_renewals_allowed(fingerprint, pay.owner_id, pay.id, renewing))
          -- E3 (20261114154823): no Individual slot or renewal is delivered
          -- while the person's package runs (until its last 7 days), even
          -- from a checkout opened before it: reconciliation, then a refund.
          and not internal.slot_package_blocks_individual(fingerprint, pay.owner_id)
          -- Never days beyond a posting route approval, or after it was
          -- paused, stopped or closed: reconciliation, then a refund.
          and internal.slot_payment_within_approval(pay.id, interval '0');
      end if;
    end if;
    fulfillable := coalesce(fulfillable,false);
    update private.payments set status = 'complete', completed_at = statement_timestamp(),
      provider_transaction_id = ev->>'provider_transaction_id', status_changed_at = statement_timestamp(),
      fulfillment_status=case when fulfillable then 'fulfilled' else 'needs_reconciliation' end
    where id = pay.id;
    if not fulfillable then
      -- Receipt of verified funds is a financial fact. Never roll it back just
      -- because the old target/account disappeared or became ineligible.
      insert into private.outbox_events(kind,subject_id,owner_id,dedupe_key)
      values('payment_reconciliation_required',pay.id,pay.owner_id,'payment_reconciliation_required:'||pay.id);
    elsif pay.product_kind = 'plan' and line_count > 0 then
      -- One entitlement per slot, each with its own line (and so its own
      -- refund); a renewal starts when its slot's last period ends.
      perform internal.issue_slot_line_entitlements(pay.id);
    elsif pay.product_kind = 'plan' then
      -- A plan payment made before slot lines existed: one entitlement.
      insert into private.entitlements (owner_id, source, area, payment_id, slot_capacity, activations_per_period,
        activation_period_days, max_photos, max_videos, starts_at, ends_at, addon_capabilities)
      values (pay.owner_id, 'retail_paid', snap->>'area', pay.id, (snap->>'slot_capacity')::integer,
        (snap->>'activations_per_period')::integer, (snap->>'activation_period_days')::integer,
        (snap->>'max_photos')::integer, (snap->>'max_videos')::integer, statement_timestamp(),
        statement_timestamp() + make_interval(days => (snap->>'duration_days')::integer),
        array(select jsonb_array_elements_text(coalesce(snap->'addon_capabilities','[]'::jsonb))));
    else
      -- Stacking: a new window starts when the member's current window of that kind ends.
      select greatest(statement_timestamp(), coalesce(max(w.ends_at), statement_timestamp())) into window_start
      from private.post_addon_windows w
      where w.post_id = pay.target_post_id and w.kind = snap->>'addon' and w.revoked_at is null;
      insert into private.post_addon_windows (post_id, kind, payment_id, starts_at, ends_at)
      values (pay.target_post_id, snap->>'addon', pay.id, window_start,
        window_start + make_interval(days => (snap->>'days')::integer));
    end if;
    vat := internal.payment_invoice_vat(pay);
    insert into private.invoices (payment_id, invoice_number, amount_ex_vat_cents, vat_cents, total_cents, description)
    values (pay.id, 'INV-' || to_char(statement_timestamp() at time zone 'Africa/Johannesburg', 'YYYYMMDD') || '-'
        || upper(left(replace(pay.id::text, '-', ''), 10)),
      pay.amount_cents - vat, vat, pay.amount_cents,
      coalesce(snap->>'invoice_description', snap->>'label', initcap(snap->>'addon') || ' ' || (snap->>'days') || ' days'));
    insert into private.outbox_events (kind, subject_id, owner_id, dedupe_key)
    values ('payment_completed', pay.id, pay.owner_id, 'payment_completed:' || pay.id);
    outcome := case when fulfillable then 'completed' else 'complete_unfulfillable_target' end;
  end if;
  insert into private.provider_events (provider, payload_sha256, merchant_reference, provider_request_id,
    provider_transaction_id, reported_status, amount_cents, currency, payment_id, outcome)
  values ('ozow', ev->>'payload_sha256', ev->>'merchant_reference', ev->>'provider_request_id',
    nullif(ev->>'provider_transaction_id', ''), ev->>'status', (ev->>'amount_cents')::bigint,
    coalesce(ev->>'currency', ''), pay.id, outcome);
  return jsonb_build_object('outcome', outcome, 'payment_id', pay.id,
    'fulfillment_status',(select p.fulfillment_status from private.payments p where p.id=pay.id));
end;
$function$;
alter function internal.apply_provider_event(jsonb) owner to postgres;
revoke all on function internal.apply_provider_event(jsonb) from public, anon, authenticated, service_role;
grant execute on function internal.apply_provider_event(jsonb) to service_role;

CREATE OR REPLACE FUNCTION internal.activate_staff_paid_payment(p_payment_id uuid, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid; buyer uuid; pay private.payments; snap jsonb; prior private.payment_activations;
  target private.posts; line_count integer := 0; made integer := 0; window_start timestamptz;
  fingerprint text; commissions integer := 0; has_lines boolean; renewing uuid[];
begin
  actor := internal.staff_actor('payments:refund');
  if p_payment_id is null or not coalesce(internal.plain_text_valid(p_reason,5,500,true),false) then
    raise exception 'payment and audit reason required' using errcode='22023';
  end if;
  select p.owner_id into buyer from private.payments p where p.id = p_payment_id;
  if buyer is null then raise exception 'payment not found' using errcode='22023'; end if;
  perform internal.assert_staff_payment_actor(actor, buyer);
  perform internal.lock_evidence_subject(buyer);
  select * into pay from private.payments p where p.id = p_payment_id for update;
  perform internal.staff_actor('payments:refund'); -- authority after any lock wait
  perform internal.assert_staff_payment_actor(actor, buyer);
  select * into prior from private.payment_activations a where a.payment_id = pay.id;
  if found then
    if prior.actor_id = actor and prior.reason = btrim(p_reason) then
      return jsonb_build_object('payment_id', pay.id, 'fulfillment_status', pay.fulfillment_status,
        'entitlements', prior.entitlements, 'addon_window', prior.addon_window, 'commissions', prior.commissions,
        'repeated', true);
    end if;
    raise exception 'this payment was already activated' using errcode='PT409', detail='payment_already_activated';
  end if;
  if pay.status <> 'complete' or pay.fulfillment_status <> 'needs_reconciliation' then
    raise exception 'only a paid payment that was not delivered can be activated' using errcode='PT409', detail='payment_not_awaiting_activation';
  end if;
  if exists(select 1 from private.payment_refund_requests r where r.payment_id = pay.id and r.status = 'awaiting_approval') then
    raise exception 'a refund of this payment is waiting for approval' using errcode='PT409', detail='refund_awaiting_approval';
  end if;
  if not exists(select 1 from private.current_account_access u where u.id = pay.owner_id) then
    raise exception 'the account that paid cannot use it now; refund instead' using errcode='PT409', detail='payment_account_unavailable';
  end if;
  if internal.customer_invoice_settled_elsewhere(pay.id) then
    raise exception 'another payment already paid this invoice (or it was voided); refund this one instead'
      using errcode='PT409', detail='invoice_paid_elsewhere';
  end if;
  snap := pay.snapshot;
  if pay.product_kind = 'addon' then
    select * into target from private.posts p where p.id = pay.target_post_id for update;
    if not (found and target.owner_id = pay.owner_id
        and target.owner_id::text = snap->>'target_owner_id'
        and target.kind = snap->>'target_kind' and target.area = snap->>'target_area'
        and (snap->>'addon' = 'urgent' or target.kind = 'event')
        and target.published_at <= clock_timestamp() and target.visible_until > clock_timestamp()
        and exists(select 1 from private.public_eligible_posts p where p.id = target.id)
        and exists(select 1 from internal.post_funding(target.id) f where f.funded_until > clock_timestamp())
        and coalesce((snap->'addon_capabilities') ? (snap->>'addon'), false)
        and internal.addon_purchase_entitlement(pay.owner_id, target.id, snap->>'addon') is not null) then
      raise exception 'the post can no longer carry this add-on; refund instead' using errcode='PT409', detail='addon_target_ineligible';
    end if;
    select greatest(statement_timestamp(), coalesce(max(w.ends_at), statement_timestamp())) into window_start
    from private.post_addon_windows w
    where w.post_id = pay.target_post_id and w.kind = snap->>'addon' and w.revoked_at is null;
    insert into private.post_addon_windows (post_id, kind, payment_id, starts_at, ends_at)
    values (pay.target_post_id, snap->>'addon', pay.id, window_start,
      window_start + make_interval(days => (snap->>'days')::integer));
  else
    has_lines := exists(select 1 from private.payment_lines l where l.payment_id = pay.id);
    if exists(select 1 from private.entitlements e where e.payment_id = pay.id) then
      raise exception 'this payment already has a slot; check it before activating' using errcode='PT409', detail='payment_slot_exists';
    end if;
    if has_lines then
      select count(*) into line_count from private.payment_lines l where l.payment_id = pay.id and l.status = 'open';
      if line_count = 0 then
        raise exception 'every slot of this payment was refunded' using errcode='PT409', detail='payment_slots_refunded';
      end if;
      if exists(select 1 from private.plan_versions v
          where v.id = pay.plan_version_id and internal.slot_package_plan(v.plan_code)) then
        -- A Multi-listing package (20261114154823): one package per account
        -- at a time.
        perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('slot-package:'||pay.owner_id::text, 707));
        if coalesce(snap->>'category', '') not in ('slot_package_add', 'slot_package_renewal')
            and internal.slot_package_open(pay.owner_id) then
          raise exception 'the account already has a package; refund this payment, or activate it once that package has ended'
            using errcode='PT409', detail='package_active';
        end if;
        if not internal.slot_packages_on_sale() then
          raise exception 'Multi-listing packages are not on sale; refund this payment' using errcode='PT403',
            detail='packages_not_on_sale';
        end if;
        if internal.current_verified_identity(pay.owner_id) is null then
          raise exception 'the member''s ID review is not accepted; refund this payment' using errcode='PT412';
        end if;
        -- Slots added part-way (P4b): only to the package they were bought for
        -- while it still runs and has room.
        if snap->>'category' = 'slot_package_add' and not internal.slot_package_add_ok(pay.owner_id,
            (snap->>'package_id')::uuid,
            (select l.slot_count from private.payment_lines l where l.payment_id = pay.id and l.line_number = 1)) then
          raise exception 'the package these slots were added to has ended or has no room; refund this payment in full'
            using errcode='PT409', detail='package_ended';
        end if;
        -- The next term of a package (B4): only while that package can still
        -- be renewed.
        if snap->>'category' = 'slot_package_renewal' and not internal.slot_package_renewal_ok(pay.owner_id,
            (snap->>'package_id')::uuid,
            (select l.slot_count from private.payment_lines l where l.payment_id = pay.id and l.line_number = 1)) then
          raise exception 'the package this renewal was for has ended or is already renewed; refund this payment in full'
            using errcode='PT409', detail='package_renewal_closed';
        end if;
      else
        -- Within the person's Individual slot limit (every account of the
        -- identity, each slot once; a renewal of a held slot adds none, and
        -- the slots renewed ahead stay within the limit).
        fingerprint := internal.slot_limit_key(pay.owner_id);
        if fingerprint is not null then
          perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('individual-slots:'||fingerprint, 707));
        end if;
        renewing := internal.slot_lines_renewing(pay.id);
        if (internal.slot_lines_adding(pay.id) > 0
            and (internal.individual_slots_counted(fingerprint, pay.owner_id, pay.id)->>'held')::integer
              + internal.slot_lines_adding(pay.id) > internal.individual_slot_limit(fingerprint))
          or (cardinality(renewing) > 0
            and not internal.individual_renewals_allowed(fingerprint, pay.owner_id, pay.id, renewing)) then
          raise exception 'more slots than the person''s limit; raise the limit or refund' using errcode='PT429', detail='slot_limit_reached';
        end if;
        -- E3: never while the person's package runs (until its last 7 days).
        if internal.slot_package_blocks_individual(fingerprint, pay.owner_id) then
          raise exception 'the person''s Multi-listing package runs; refund this payment' using errcode='PT409',
            detail='package_active';
        end if;
        -- Never days beyond a posting route approval, or while it does not run.
        if not internal.slot_payment_within_approval(pay.id, interval '0') then
          raise exception 'the account''s approval to post does not cover these days; refund this payment'
            using errcode='PT409', detail='posting_approval_ends_first';
        end if;
      end if;
      made := internal.issue_slot_line_entitlements(pay.id);
    else
      insert into private.entitlements (owner_id, source, area, payment_id, slot_capacity, activations_per_period,
        activation_period_days, max_photos, max_videos, starts_at, ends_at, addon_capabilities)
      values (pay.owner_id, 'retail_paid', snap->>'area', pay.id, (snap->>'slot_capacity')::integer,
        (snap->>'activations_per_period')::integer, (snap->>'activation_period_days')::integer,
        (snap->>'max_photos')::integer, (snap->>'max_videos')::integer, statement_timestamp(),
        statement_timestamp() + make_interval(days => (snap->>'duration_days')::integer),
        array(select jsonb_array_elements_text(coalesce(snap->'addon_capabilities','[]'::jsonb))));
      get diagnostics made = row_count;
    end if;
  end if;
  -- The status stays complete, so the commission trigger does not fire: the
  -- delivered purchase earns its commission here.
  update private.payments set fulfillment_status = 'fulfilled' where id = pay.id;
  commissions := internal.payment_delivery_commission(pay.id);
  perform internal.staff_actor('payments:refund');
  perform internal.assert_staff_payment_actor(actor, buyer);
  insert into private.payment_activations (payment_id, actor_id, reason, entitlements, addon_window, commissions)
    values (pay.id, actor, btrim(p_reason), made, pay.product_kind = 'addon', commissions);
  return jsonb_build_object('payment_id', pay.id, 'fulfillment_status', 'fulfilled', 'entitlements', made,
    'addon_window', pay.product_kind = 'addon', 'commissions', commissions, 'repeated', false);
end;
$function$;
alter function internal.activate_staff_paid_payment(uuid,text) owner to postgres;
revoke all on function internal.activate_staff_paid_payment(uuid,text) from public, anon, authenticated, service_role;
grant execute on function internal.activate_staff_paid_payment(uuid,text) to authenticated;

CREATE OR REPLACE FUNCTION internal.get_my_slots()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); verified text; fingerprint text; counted jsonb; raise_ends timestamptz;
  result jsonb;
begin
  -- "verified" says whether the member may buy: an accepted ID review, or a
  -- running approval on an open posting route.
  verified:=internal.posting_permission_key(actor, null);
  fingerprint:=coalesce(verified, internal.slot_limit_key(actor));
  counted:=internal.individual_slots_counted(fingerprint, actor, null);
  select l.ends_at into raise_ends from private.individual_slot_limits l
    where l.identity_hmac=fingerprint and l.revoked_at is null and l.ends_at>clock_timestamp();
  select jsonb_build_object(
    'slots', coalesce((select jsonb_agg(s.slot order by s.ended, s.ends_at, s.id) from (
        select e.id, e.ends_at, e.ends_at<=statement_timestamp() as ended, jsonb_build_object(
          'id', e.id, 'source', e.source,
          'individual', coalesce(internal.individual_slot_plan(v.plan_code), false),
          'label', coalesce(v.label, pay.snapshot->>'label'),
          'area', e.area, 'starts_at', e.starts_at, 'ends_at', e.ends_at,
          'state', case when e.ends_at>statement_timestamp() then 'active' else 'ended' end,
          'places', e.slot_capacity,
          'sponsor', (select o.name from private.organisation_sponsorships sp
              join private.organisations o on o.id=sp.organisation_id where sp.entitlement_id=e.id limit 1),
          'posts', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'area', x.area,
                'title', x.title, 'status', x.status, 'deletes_at', x.deletes_at) order by x.activated_at, x.id)
              from (select distinct on (p.id) p.id, p.kind, p.area, p.title, p.status, p.deletes_at, a.activated_at
                from private.post_activations a join private.posts p on p.id=a.post_id
                where a.entitlement_id=e.id and p.owner_id=actor and p.edit_of is null
                  and (a.released_at is null
                    or (e.ends_at<=statement_timestamp() and a.release_reason in ('expired','entitlement_ended')
                      and p.status='expired' and p.deletes_at>statement_timestamp()
                      and not exists(select 1 from private.post_activations n where n.post_id=p.id and n.released_at is null)))
                order by p.id, a.activated_at desc) x), '[]')) as slot
        from private.entitlements e
          left join private.payment_lines l on l.id=e.payment_line_id
          left join private.plan_versions v on v.id=l.plan_version_id
          left join private.payments pay on pay.id=e.payment_id
        where e.owner_id=actor and e.status='active' and e.starts_at<=statement_timestamp()
          and e.ends_at>statement_timestamp()-interval '3 days'
        order by e.ends_at desc limit 200) s), '[]'),
    'individual', jsonb_build_object('verified', verified is not null,
      'held', (counted->>'held')::integer, 'pending', (counted->>'pending')::integer,
      'limit', internal.individual_slot_limit(fingerprint), 'limit_ends_at', raise_ends)) into result;
  perform internal.price_draft_actor();
  return result;
end;
$function$;
alter function internal.get_my_slots() owner to postgres;
revoke all on function internal.get_my_slots() from public, anon, authenticated, service_role;
grant execute on function internal.get_my_slots() to authenticated;

CREATE OR REPLACE FUNCTION internal.get_my_slots_v2()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); verified text; fingerprint text; counted jsonb; raise_ends timestamptz;
  approval_ends timestamptz; shortest integer;
  result jsonb;
begin
  -- "verified" says whether the member may buy: an accepted ID review, or a
  -- running approval on an open posting route.
  verified:=internal.posting_permission_key(actor, null);
  fingerprint:=coalesce(verified, internal.slot_limit_key(actor));
  counted:=internal.individual_slots_counted(fingerprint, actor, null);
  -- With a posting route approval a slot can be renewed only while the
  -- shortest term on sale still fits in it.
  approval_ends:=internal.slot_approval_ends(actor);
  select min(p.duration_days) into shortest from private.plan_versions p
    where p.retired_at is null and p.is_public and internal.individual_slot_plan(p.plan_code);
  select l.ends_at into raise_ends from private.individual_slot_limits l
    where l.identity_hmac=fingerprint and l.revoked_at is null and l.ends_at>clock_timestamp();
  select jsonb_build_object(
    'slots', coalesce((select jsonb_agg(s.slot order by s.ended, s.ends_at, s.id) from (
        select e.id, e.ends_at, e.ends_at<=statement_timestamp() as ended, jsonb_build_object(
          'id', e.id, 'source', e.source,
          'individual', coalesce(internal.individual_slot_plan(v.plan_code), false),
          'label', coalesce(v.label, pay.snapshot->>'label'),
          'area', e.area, 'starts_at', e.starts_at, 'ends_at', e.ends_at,
          'state', case when e.starts_at>statement_timestamp() then 'upcoming'
            when e.ends_at>statement_timestamp() then 'active' else 'ended' end,
          'places', e.slot_capacity,
          'sponsor', (select o.name from private.organisation_sponsorships sp
              join private.organisations o on o.id=sp.organisation_id where sp.entitlement_id=e.id limit 1),
          -- Renewing: an Individual slot that is still held can be renewed
          -- from 14 days before it ends (renew_opens_at); renewed_until is
          -- the end of its unbroken run of renewed periods.
          'renewable', coalesce(internal.individual_slot_plan(v.plan_code), false) and l.status='open'
            and pay.status='complete' and internal.slot_chain_held(e.id)
            and internal.slot_chain_last_end(e.id)<=clock_timestamp()+internal.slot_renewal_window()
            and (approval_ends is null or coalesce(internal.slot_chain_last_end(e.id)
              +make_interval(days=>shortest)+interval '2 hours'<=approval_ends, false)),
          'renew_opens_at', case when coalesce(internal.individual_slot_plan(v.plan_code), false) and l.status='open'
              and pay.status='complete' and internal.slot_chain_held(e.id)
            then internal.slot_chain_last_end(e.id)-internal.slot_renewal_window() end,
          'renewed_until', case when internal.slot_chain_end(e.id)>e.ends_at then internal.slot_chain_end(e.id) end,
          'renewals', coalesce((select jsonb_agg(jsonb_build_object('id', n.id, 'starts_at', n.starts_at,
                'ends_at', n.ends_at) order by n.starts_at, n.id)
              from private.entitlements n where n.slot_id=coalesce(e.slot_id, e.id) and n.status='active'
                and n.starts_at>greatest(e.starts_at, statement_timestamp())), '[]'),
          'posts', coalesce((select jsonb_agg(jsonb_build_object('id', x.id, 'kind', x.kind, 'area', x.area,
                'title', x.title, 'status', x.status, 'deletes_at', x.deletes_at) order by x.activated_at, x.id)
              from (select distinct on (p.id) p.id, p.kind, p.area, p.title, p.status, p.deletes_at, a.activated_at
                from private.post_activations a join private.posts p on p.id=a.post_id
                where p.owner_id=actor and p.edit_of is null
                  and (a.entitlement_id=e.id
                    -- a post still in the period that just ended, waiting to move to this one
                    or (a.released_at is null and a.entitlement_id in (select c.id from private.entitlements c
                      where c.id<>e.id and (c.id=coalesce(e.slot_id, e.id) or c.slot_id=coalesce(e.slot_id, e.id))
                        and c.ends_at<=statement_timestamp() and c.ends_at>=e.starts_at
                        and e.starts_at<=statement_timestamp())))
                  and (a.released_at is null
                    or (a.entitlement_id=e.id and e.ends_at<=statement_timestamp()
                      and a.release_reason in ('expired','entitlement_ended')
                      and p.status='expired' and p.deletes_at>statement_timestamp()
                      and not exists(select 1 from private.post_activations n where n.post_id=p.id and n.released_at is null)))
                order by p.id, a.activated_at desc) x), '[]')) as slot
        from private.entitlements e
          left join private.payment_lines l on l.id=e.payment_line_id
          left join private.plan_versions v on v.id=l.plan_version_id
          left join private.payments pay on pay.id=e.payment_id
        where e.owner_id=actor and e.status='active' and e.ends_at>statement_timestamp()-interval '3 days'
          -- the current period of each slot, a period that ended in the last
          -- 3 days unless the next one followed on from it, and a renewal
          -- waiting to start when its slot has no current period
          and (e.starts_at<=statement_timestamp() or not exists(select 1 from private.entitlements c
            where (c.id=coalesce(e.slot_id, e.id) or c.slot_id=coalesce(e.slot_id, e.id)) and c.id<>e.id
              and c.status='active' and c.starts_at<=statement_timestamp() and c.ends_at>statement_timestamp()))
          and (e.starts_at<=statement_timestamp() or not exists(select 1 from private.entitlements c
            where c.slot_id=coalesce(e.slot_id, e.id) and c.id<>e.id and c.status='active'
              and c.starts_at>statement_timestamp() and c.starts_at<e.starts_at))
          and not (e.ends_at<=statement_timestamp() and exists(select 1 from private.entitlements n
            where n.slot_id=coalesce(e.slot_id, e.id) and n.id<>e.id and n.status='active'
              and n.starts_at<=e.ends_at and n.ends_at>e.ends_at))
        order by e.ends_at desc limit 200) s), '[]'),
    'individual', jsonb_build_object('verified', verified is not null,
      'held', (counted->>'held')::integer, 'pending', (counted->>'pending')::integer,
      'renewed_ahead', internal.individual_slots_extended(fingerprint, actor, null, null, null),
      'limit', internal.individual_slot_limit(fingerprint), 'limit_ends_at', raise_ends)) into result;
  perform internal.price_draft_actor();
  return result;
end;
$function$;
alter function internal.get_my_slots_v2() owner to postgres;
revoke all on function internal.get_my_slots_v2() from public, anon, authenticated, service_role;
grant execute on function internal.get_my_slots_v2() to authenticated;

CREATE OR REPLACE FUNCTION internal.get_my_frontend_posting_allowance_v2(p_area text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor();fingerprint text;claimed boolean;eligible boolean;result jsonb;
begin
  if p_area is null or p_area not in('market','business','tourism_events') then
    raise exception 'posting area required' using errcode='22023';end if;
  fingerprint:=internal.current_verified_identity(actor);
  claimed:=exists(select 1 from private.trial_identities t where t.owner_id=actor or t.identity_hmac=fingerprint);
  -- A post waiting for the free week (internal.queue_intro_trial) uses the
  -- offer. The free week is 7 days: the 30-day choice is not available.
  eligible:=not claimed and not exists(select 1 from private.banned_identities b where b.identity_hmac=fingerprint and b.retain_until>clock_timestamp())
    and not internal.intro_trial_waiting(actor)
    -- The free week is for accounts with an ID review, not for a posting route.
    and internal.slot_approval_ends(actor) is null;
  -- Eligibility here is a display hint, including before identity review. The
  -- existing grant derives the verified identity and rechecks claims atomically.
  with usable as (
    select e.*,pay.snapshot from private.entitlements e left join private.payments pay on pay.id=e.payment_id
    where (e.area is null or e.area=p_area) and internal.entitlement_usable(e.status,e.starts_at,e.ends_at)
      and (e.owner_id=actor or exists(select 1 from private.entitlement_members m where m.entitlement_id=e.id and m.member_id=actor))
      and exists(select 1 from private.current_account_access a where a.id=e.owner_id)
      and (e.source<>'retail_paid' or (pay.status='complete' and pay.owner_id=e.owner_id))
  ) select jsonb_build_object(
    'account_id',actor,'profile_exists',exists(select 1 from private.profiles p where p.account_id=actor),
    'capacity',coalesce(sum(u.slot_capacity),0),
    'used',coalesce(sum(a.active_count),0),
    'creation_remaining',coalesce(sum(greatest(0,least(u.slot_capacity-a.active_count,
        coalesce(u.activations_per_period-a.period_count,u.slot_capacity)))),0),
    'max_photos',coalesce(max(u.max_photos),case when eligible then 10 else 0 end),
    'max_videos',coalesce(max(u.max_videos),case when eligible then 1 else 0 end),
    'tier',case when count(*)=0 then 'free' else coalesce((select case when x.slot_capacity>1 then 'enterprise'
      when (x.snapshot->>'duration_days')::integer=30 then 'month' when (x.snapshot->>'duration_days')::integer=90 then 'quarter'
      when (x.snapshot->>'duration_days')::integer=180 then 'half_year' else 'active' end
      from usable x where x.source='retail_paid' order by (x.snapshot->>'duration_days')::integer desc,x.id limit 1),'active') end,
    'trial_ends_at',max(u.ends_at) filter(where u.source='intro_trial'),
    'trial_used',claimed,'trial_offer',jsonb_build_object('eligible',eligible,'sevenDayAvailable',eligible,
      'thirtyDayAvailable',false,'remaining',null,'launchEnabled',true,'shortDays',7,'longDays',30),
    -- Save as template on the Edit listing page reads this instead of its own
    -- request (the same rule as internal.list_my_post_templates).
    'package_running',exists(select 1 from internal.slot_package_now(actor))
  ) into result from usable u cross join lateral (
      select internal.slot_posts_held(u.id) as active_count,
        internal.slot_posts_started(u.id,statement_timestamp()-make_interval(days=>u.activation_period_days)) as period_count
    ) a;
  perform internal.price_draft_actor();return result;
end$function$;
alter function internal.get_my_frontend_posting_allowance_v2(text) owner to postgres;
revoke all on function internal.get_my_frontend_posting_allowance_v2(text) from public, anon, authenticated, service_role;
grant execute on function internal.get_my_frontend_posting_allowance_v2(text) to authenticated;

CREATE OR REPLACE FUNCTION internal.get_my_intro_trial()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); fingerprint text; running private.entitlements; result jsonb;
begin
  select e.* into running from private.entitlements e
    where e.owner_id=actor and e.source='intro_trial' and internal.entitlement_usable(e.status,e.starts_at,e.ends_at)
    order by e.ends_at desc,e.id limit 1;
  fingerprint:=internal.current_verified_identity(actor);
  result:=jsonb_build_object('status',case
      when running.id is not null then 'running'
      when exists(select 1 from private.trial_identities t where t.owner_id=actor or t.identity_hmac=fingerprint) then 'used'
      when exists(select 1 from private.banned_identities b where b.identity_hmac=fingerprint and b.retain_until>clock_timestamp()) then 'unavailable'
      -- The free week is for accounts with an ID review, not for a posting route.
      when internal.slot_approval_ends(actor) is not null then 'unavailable'
      when internal.intro_trial_waiting(actor) then 'awaiting_approval'
      else 'available' end,
    'starts_at',running.starts_at,'ends_at',running.ends_at);
  perform internal.price_draft_actor();
  return result;
end;
$function$;
alter function internal.get_my_intro_trial() owner to postgres;
revoke all on function internal.get_my_intro_trial() from public, anon, authenticated, service_role;
grant execute on function internal.get_my_intro_trial() to authenticated;

commit;
