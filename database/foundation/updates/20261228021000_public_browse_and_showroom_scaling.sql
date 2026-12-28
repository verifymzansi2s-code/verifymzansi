-- Scale public browse, text search, and showroom reads without denormalization.
--
-- Keeps every eligibility rule, search rank, facet count, and showroom fairness
-- rule live at read time while cutting 12-month volume read latency below 200 ms:
--
-- 1. Payment-owner integrity constraints and five narrow indexes:
--    - private.payments_id_owner_key (UNIQUE (id, owner_id)) and
--      private.entitlements_payment_owner_fkey (FOREIGN KEY (payment_id, owner_id)
--      REFERENCES private.payments(id, owner_id) ON DELETE RESTRICT), backed by
--      private.entitlements_payment_owner_idx: enforce payment/entitlement owner
--      consistency in the engine so read queries only need to exclude non-complete
--      payments.
--    - private.payments_not_complete_id_idx: partial index on non-complete
--      payments (WHERE status <> 'complete'), replacing a full payments table scan.
--    - private.media_objects_ready_video_idx: covers ready video lookups when
--      the showroom video nudge is active (nudge > 0).
--    - private.posts_live_non_event_elig_idx: narrow covering partial index on
--      live non-event posts (skips wide text columns).
--    - private.post_media_purpose_position_post_idx: enables exact pigeonhole
--      pre-filtering for per-post photo/video allowances without full media
--      table aggregation on every browse query.
-- 2. private.current_account_access (security_invoker = true): unifies the
--    three account block checks into one NOT EXISTS anti-join.
-- 3. private.public_eligible_posts (security_invoker = true): splits event,
--    active-period paid/grant, and renewal-bridged grants into three mutually
--    exclusive UNION ALL branches; checks blocked accounts via a single-pass
--    InitPlan over invalid/blocked rows instead of probing every valid user,
--    excludes non-complete payments via a partial-index InitPlan,
--    pre-filters media allowances by exact pigeonhole bounds with
--    count(DISTINCT) verification, and resolves expired renewal/package/
--    takeover grants live via internal.slot_chain_end.
-- 4. internal.search_text_candidates(text[], text) (new internal helper) and
--    internal.search_posts(jsonb): resolves text search terms via separate GIN
--    document and trigram index scans (with function-scoped random_page_cost
--    1.1 so GIN trigram lookup never falls back to a sequential scan while
--    leaving public_eligible_posts hash plans untouched), joins
--    private.public_eligible_posts directly, narrows the materialized matches
--    CTE to facet/sort columns to avoid temp disk spills, and forces custom
--    plans.
-- 5. internal.showroom_feed(jsonb): materializes shared CTEs once, uses float8
--    arithmetic for internal turn/nudge ordering, guards video-nudge reads by
--    nudge > 0, streams single-queue home requests directly into a top-N sort,
--    and uses bounded per-queue top-N sorting when a province is supplied.
--
-- Expand/replace only: two constraints, five indexes, and one internal helper added; two private
-- views and two internal functions replaced with identical signatures, columns,
-- and grants.
-- ORDER: apply first, then merge. The live website works with it unchanged.
-- Read-only preflight: ../preflight/20261228021000_public_browse_and_showroom_scaling.check.sql.
-- Rollback: ../rollback/20261228021000_public_browse_and_showroom_scaling.down.sql.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare
  body text;
  idx_pay constant regclass := to_regclass('private.payments_not_complete_id_idx');
  idx_ent_pay constant regclass := to_regclass('private.entitlements_payment_owner_idx');
  idx_vid constant regclass := to_regclass('private.media_objects_ready_video_idx');
  idx_posts constant regclass := to_regclass('private.posts_live_non_event_elig_idx');
  idx_pm constant regclass := to_regclass('private.post_media_purpose_position_post_idx');
  con_pay text;
  con_ent text;
begin
  body := (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p where p.oid = to_regprocedure('internal.search_text_candidates(text[],text)'));
  if body is not null and body <> 'f3f62ee83c56c4ddcb7b68bdb9df80d7' then
    raise exception 'public browse scaling precondition: internal.search_text_candidates(text[],text) has another body (%)', body using errcode='55000';
  end if;
  body := (select md5(replace(pg_get_viewdef(to_regclass('private.current_account_access'), true), E'\r\n', E'\n')));
  if body is null or body not in ('9a1f4dc3790898dba79a3074d97e4ee7', 'c01dd8532db004dbffd48d4d5b3e3889') then
    raise exception 'public browse scaling precondition: private.current_account_access is not a reviewed view (%)', coalesce(body, 'absent') using errcode='55000';
  end if;
  body := (select md5(replace(pg_get_viewdef(to_regclass('private.public_eligible_posts'), true), E'\r\n', E'\n')));
  if body is null or body not in ('921182c5875ae0f33536c11e2b85c8a2', '9fca084596eb68ae34deed1651b38a70') then
    raise exception 'public browse scaling precondition: private.public_eligible_posts is not a reviewed view (%)', coalesce(body, 'absent') using errcode='55000';
  end if;
  body := (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p where p.oid = to_regprocedure('internal.search_posts(jsonb)'));
  if body is null or body not in ('189e27da5609c606b7b6c0eb9d968cbe', 'b30674dad663d29da115b16e9f591a29') then
    raise exception 'public browse scaling precondition: internal.search_posts(jsonb) is not a reviewed body (%)', coalesce(body, 'absent') using errcode='55000';
  end if;
  body := (select md5(replace(p.prosrc, E'\r\n', E'\n')) from pg_proc p where p.oid = to_regprocedure('internal.showroom_feed(jsonb)'));
  if body is null or body not in ('090e1efb3c3551c0e7a3a0552e7dfc0e', 'c7bb6c564a9ae9750503b41d3c219508') then
    raise exception 'public browse scaling precondition: internal.showroom_feed(jsonb) is not a reviewed body (%)', coalesce(body, 'absent') using errcode='55000';
  end if;
  if idx_pay is not null and pg_catalog.pg_get_indexdef(idx_pay) is distinct from
    'CREATE INDEX payments_not_complete_id_idx ON private.payments USING btree (id) WHERE (status <> ''complete''::text)' then
    raise exception 'public browse scaling precondition: private.payments_not_complete_id_idx has another definition' using errcode='55000';
  end if;
  if idx_ent_pay is not null and pg_catalog.pg_get_indexdef(idx_ent_pay) is distinct from
    'CREATE INDEX entitlements_payment_owner_idx ON private.entitlements USING btree (payment_id, owner_id) WHERE (payment_id IS NOT NULL)' then
    raise exception 'public browse scaling precondition: private.entitlements_payment_owner_idx has another definition' using errcode='55000';
  end if;
  if idx_vid is not null and pg_catalog.pg_get_indexdef(idx_vid) is distinct from
    'CREATE INDEX media_objects_ready_video_idx ON private.media_objects USING btree (id) WHERE ((kind = ''video''::text) AND (state = ''ready''::text))' then
    raise exception 'public browse scaling precondition: private.media_objects_ready_video_idx has another definition' using errcode='55000';
  end if;
  if idx_posts is not null and pg_catalog.pg_get_indexdef(idx_posts) is distinct from
    'CREATE INDEX posts_live_non_event_elig_idx ON private.posts USING btree (id, owner_id, area, published_at) WHERE ((status = ''live''::text) AND (kind <> ''event''::text))' then
    raise exception 'public browse scaling precondition: private.posts_live_non_event_elig_idx has another definition' using errcode='55000';
  end if;
  if idx_pm is not null and pg_catalog.pg_get_indexdef(idx_pm) is distinct from
    'CREATE INDEX post_media_purpose_position_post_idx ON private.post_media USING btree (purpose, "position", post_id)' then
    raise exception 'public browse scaling precondition: private.post_media_purpose_position_post_idx has another definition' using errcode='55000';
  end if;
  select pg_catalog.pg_get_constraintdef(oid) into con_pay
    from pg_constraint where conname = 'payments_id_owner_key' and conrelid = 'private.payments'::regclass;
  if con_pay is not null and con_pay is distinct from 'UNIQUE (id, owner_id)' then
    raise exception 'public browse scaling precondition: private.payments_id_owner_key has another definition' using errcode='55000';
  end if;
  select pg_catalog.pg_get_constraintdef(oid) into con_ent
    from pg_constraint where conname = 'entitlements_payment_owner_fkey' and conrelid = 'private.entitlements'::regclass;
  if con_ent is not null and con_ent is distinct from 'FOREIGN KEY (payment_id, owner_id) REFERENCES private.payments(id, owner_id) ON DELETE RESTRICT' then
    raise exception 'public browse scaling precondition: private.entitlements_payment_owner_fkey has another definition' using errcode='55000';
  end if;
end$$;

do $$begin
  if not exists (select 1 from pg_constraint where conname = 'payments_id_owner_key' and conrelid = 'private.payments'::regclass) then
    alter table private.payments add constraint payments_id_owner_key unique (id, owner_id);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'entitlements_payment_owner_fkey' and conrelid = 'private.entitlements'::regclass) then
    alter table private.entitlements add constraint entitlements_payment_owner_fkey foreign key (payment_id, owner_id) references private.payments (id, owner_id) on delete restrict;
  end if;
end$$;

create index if not exists payments_not_complete_id_idx
  on private.payments (id)
  where (status <> 'complete'::text);
create index if not exists entitlements_payment_owner_idx
  on private.entitlements (payment_id, owner_id)
  where (payment_id is not null);

create index if not exists media_objects_ready_video_idx
  on private.media_objects (id)
  where (kind = 'video'::text and state = 'ready'::text);

create index if not exists posts_live_non_event_elig_idx
  on private.posts (id, owner_id, area, published_at)
  where (status = 'live'::text and kind <> 'event'::text);

create index if not exists post_media_purpose_position_post_idx
  on private.post_media (purpose, "position", post_id);

create or replace view private.current_account_access with (security_invoker=true) as
select u.id
from auth.users u
where u.is_anonymous is false
  and u.deleted_at is null
  and u.email_confirmed_at is not null
  and (u.banned_until is null or u.banned_until <= statement_timestamp())
  and not exists (
    select 1
    from (
      select c.user_id as id from private.account_closures c
      union all
      select c.subject_id as id
      from private.decisions d
      join private.evidence_cases c on c.id = d.case_id
      left join private.frontend_account_restrictions x on x.decision_id = d.id and not x.emergency
      where d.status = 'approved'::text and d.action = 'restrict_account'::text and x.lifted_at is null
        and (d.scope_kind = any (array['native'::text, 'report_ban'::text])
          or least(d.approved_at + make_interval(days => d.suspension_days), x.ends_at) > statement_timestamp())
      union all
      select x.account_id as id
      from private.frontend_account_restrictions x
      where x.emergency and x.lifted_at is null and x.ends_at > statement_timestamp()
    ) blocked
    where blocked.id = u.id
  );
alter view private.current_account_access owner to postgres;
revoke all on private.current_account_access from public;

create or replace view private.public_eligible_posts with (security_invoker=true) as
select p.id
from private.posts p
join private.event_details ev on ev.post_id = p.id
where p.status = 'live'::text
  and p.kind = 'event'::text
  and p.published_at <= statement_timestamp()
  and p.visible_until > statement_timestamp()
  and ev.ends_at > statement_timestamp()
  and not (p.owner_id = any (array(
    select blocked_acct.id from (
    select u.id from auth.users u
    where u.is_anonymous is not false
       or u.deleted_at is not null
       or u.email_confirmed_at is null
       or u.banned_until > statement_timestamp()
    union all
    select c.user_id as id from private.account_closures c
    union all
    select c.subject_id as id
    from private.decisions d
    join private.evidence_cases c on c.id = d.case_id
    left join private.frontend_account_restrictions x on x.decision_id = d.id and not x.emergency
    where d.status = 'approved'::text and d.action = 'restrict_account'::text and x.lifted_at is null
      and (d.scope_kind = any (array['native'::text, 'report_ban'::text])
        or least(d.approved_at + make_interval(days => d.suspension_days), x.ends_at) > statement_timestamp())
    union all
    select x.account_id as id
    from private.frontend_account_restrictions x
    where x.emergency and x.lifted_at is null and x.ends_at > statement_timestamp()
  ) blocked_acct
    where blocked_acct.id is not null
  )))
  and not (p.id = any (array(
    select h.post_id from private.frontend_content_holds h
    where h.released_at is null and h.post_id is not null
  )))
union all
select p.id
from private.posts p
join private.post_activations a
  on a.post_id = p.id and a.released_at is null
join private.entitlements e_1 on e_1.id = a.entitlement_id
where p.status = 'live'::text
  and p.kind <> 'event'::text
  and p.published_at <= statement_timestamp()
  and e_1.status = 'active'::text
  and e_1.starts_at <= statement_timestamp()
  and e_1.ends_at > statement_timestamp()
  and e_1.owner_id is not null
  and not (
    e_1.source = 'retail_paid'::text
    and e_1.payment_id = any (array(
      select pay.id from private.payments pay
      where pay.status <> 'complete'::text
    ))
  )
  and (case when a.owner_id is distinct from p.owner_id then false when e_1.area is not null and e_1.area <> p.area then false else true end)
  and not (p.owner_id = any (array(
    select blocked_acct.id from (
    select u.id from auth.users u
    where u.is_anonymous is not false
       or u.deleted_at is not null
       or u.email_confirmed_at is null
       or u.banned_until > statement_timestamp()
    union all
    select c.user_id as id from private.account_closures c
    union all
    select c.subject_id as id
    from private.decisions d
    join private.evidence_cases c on c.id = d.case_id
    left join private.frontend_account_restrictions x on x.decision_id = d.id and not x.emergency
    where d.status = 'approved'::text and d.action = 'restrict_account'::text and x.lifted_at is null
      and (d.scope_kind = any (array['native'::text, 'report_ban'::text])
        or least(d.approved_at + make_interval(days => d.suspension_days), x.ends_at) > statement_timestamp())
    union all
    select x.account_id as id
    from private.frontend_account_restrictions x
    where x.emergency and x.lifted_at is null and x.ends_at > statement_timestamp()
  ) blocked_acct
    where blocked_acct.id is not null
  )))
  and (
    e_1.owner_id = p.owner_id
    or (
      exists (select 1 from private.current_account_access fo where fo.id = e_1.owner_id)
      and exists (select 1 from private.entitlement_members m where m.entitlement_id = e_1.id and m.member_id = p.owner_id)
    )
  )
  and not (
    p.id = any (array(
      with mins as materialized (
        select coalesce(min(e0.max_photos), 0) as mp, coalesce(min(e0.max_videos), 0) as mv
        from private.entitlements e0
        where e0.status = 'active'::text and e0.ends_at > statement_timestamp()
      )
      select pm.post_id from private.post_media pm, mins
      where pm.purpose = 'video'::text and pm.position >= mins.mv
      union
      select pm.post_id from private.post_media pm, mins
      where pm.purpose = 'gallery'::text and pm.position >= greatest(mins.mp - 2, 0)
      union
      select pm.post_id from private.post_media pm, mins
      where mins.mp <= 1 and pm.purpose in ('cover'::text, 'logo'::text)
    ))
    and (
      (select count(distinct pm.object_id) from private.post_media pm where pm.post_id = p.id and pm.purpose <> 'video'::text) > e_1.max_photos
      or (select count(distinct pm.object_id) from private.post_media pm where pm.post_id = p.id and pm.purpose = 'video'::text) > e_1.max_videos
    )
  )
  and not (p.id = any (array(
    select h.post_id from private.frontend_content_holds h
    where h.released_at is null and h.post_id is not null
  )))
union all
select p.id
from (
  select e2.id
  from private.entitlements n
  join private.entitlements e2 on (e2.id = n.slot_id or e2.slot_id = n.slot_id)
  where n.slot_id is not null and n.status = 'active'::text and n.ends_at > statement_timestamp()
  union
  select e2.id
  from private.entitlements n
  join private.entitlements e2 on e2.package_id = n.package_id
  where n.package_id is not null and n.status = 'active'::text and n.ends_at > statement_timestamp()
  union
  select e2.id
  from private.entitlements n
  join private.entitlements e2 on e2.owner_id = n.owner_id and e2.package_id is null and e2.source = 'retail_paid'::text
  where n.package_id is not null and n.status = 'active'::text and n.ends_at > statement_timestamp()
) bridged
join private.entitlements e_1 on e_1.id = bridged.id
join private.post_activations a on a.entitlement_id = e_1.id and a.released_at is null
join private.posts p on p.id = a.post_id
join private.current_account_access u on u.id = p.owner_id
where p.status = 'live'::text
  and p.kind <> 'event'::text
  and p.published_at <= statement_timestamp()
  and a.owner_id = p.owner_id
  and e_1.status = 'active'::text
  and e_1.starts_at <= statement_timestamp()
  and e_1.ends_at <= statement_timestamp()
  and internal.slot_chain_end(e_1.id) > statement_timestamp()
  and (e_1.area is null or e_1.area = p.area)
  and (
    e_1.owner_id = p.owner_id
    or (
      exists (select 1 from private.current_account_access fo where fo.id = e_1.owner_id)
      and exists (select 1 from private.entitlement_members m where m.entitlement_id = e_1.id and m.member_id = p.owner_id)
    )
  )
  and (
    e_1.source <> 'retail_paid'::text
    or exists (
      select 1 from private.payments pay
      where pay.id = e_1.payment_id and pay.owner_id = e_1.owner_id and pay.status = 'complete'::text
    )
  )
  and (select count(distinct pm.object_id) from private.post_media pm where pm.post_id = p.id and pm.purpose <> 'video'::text) <= e_1.max_photos
  and (select count(distinct pm.object_id) from private.post_media pm where pm.post_id = p.id and pm.purpose = 'video'::text) <= e_1.max_videos
  and not exists (
    select 1 from private.frontend_content_holds h
    where h.post_id = p.id and h.released_at is null
  );
alter view private.public_eligible_posts owner to postgres;
revoke all on private.public_eligible_posts from public;

CREATE OR REPLACE FUNCTION internal.search_text_candidates(p_terms text[], p_area text DEFAULT NULL::text)
 RETURNS uuid[]
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
 SET pg_trgm.word_similarity_threshold TO '0.5'
 SET plan_cache_mode TO 'force_custom_plan'
 SET random_page_cost TO '1.1'
AS $function$
declare
  v_term text;
  v_term_q tsquery;
  v_term_ids uuid[];
begin
  if p_terms is null then
    return null;
  end if;
  v_term_ids := null;
  foreach v_term in array p_terms loop
    v_term_q := to_tsquery('simple', v_term || ':*');
    if v_term_ids is null then
      if length(v_term) >= 4 then
        select coalesce(array_agg(t.post_id), '{}'::uuid[]) into v_term_ids
        from (
          select d.post_id
          from private.post_search_documents d
          where d.is_visible
            and (p_area is null or d.area = p_area)
            and d.document @@ v_term_q
          union
          select d.post_id
          from private.post_search_documents d
          where d.is_visible
            and (p_area is null or d.area = p_area)
            and d.search_text OPERATOR(extensions.%>) v_term
            and extensions.word_similarity(v_term, d.search_text) >= 0.5
        ) t;
      else
        select coalesce(array_agg(d.post_id), '{}'::uuid[]) into v_term_ids
        from private.post_search_documents d
        where d.is_visible
          and (p_area is null or d.area = p_area)
          and d.document @@ v_term_q;
      end if;
    elsif cardinality(v_term_ids) > 2000 then
      if length(v_term) >= 4 then
        select coalesce(array_agg(t.post_id), '{}'::uuid[]) into v_term_ids
        from (
          select d.post_id
          from private.post_search_documents d
          where d.is_visible
            and d.post_id = any(v_term_ids)
            and d.document @@ v_term_q
          union
          select d.post_id
          from private.post_search_documents d
          where d.is_visible
            and d.post_id = any(v_term_ids)
            and d.search_text OPERATOR(extensions.%>) v_term
            and extensions.word_similarity(v_term, d.search_text) >= 0.5
        ) t;
      else
        select coalesce(array_agg(d.post_id), '{}'::uuid[]) into v_term_ids
        from private.post_search_documents d
        where d.is_visible
          and d.post_id = any(v_term_ids)
          and d.document @@ v_term_q;
      end if;
    else
      if length(v_term) >= 4 then
        select coalesce(array_agg(d.post_id), '{}'::uuid[]) into v_term_ids
        from private.post_search_documents d
        where d.post_id = any(v_term_ids)
          and (d.document @@ v_term_q or extensions.word_similarity(v_term, d.search_text) >= 0.5);
      else
        select coalesce(array_agg(d.post_id), '{}'::uuid[]) into v_term_ids
        from private.post_search_documents d
        where d.post_id = any(v_term_ids)
          and d.document @@ v_term_q;
      end if;
    end if;
    exit when cardinality(v_term_ids) = 0;
  end loop;
  return v_term_ids;
end;
$function$;
alter function internal.search_text_candidates(text[],text) owner to postgres;
revoke all on function internal.search_text_candidates(text[],text) from public;

CREATE OR REPLACE FUNCTION internal.search_posts(p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
declare
  req jsonb := coalesce(p_request, '{}');
  allowed text[] := array['q', 'sort', 'area', 'category', 'activity', 'province', 'city', 'price_mode',
    'min_price_cents', 'max_price_cents', 'condition', 'attributes', 'cursor', 'limit', 'offset', 'post_id', 'business_type', 'event_state', 'event_order', 'storefront', 'make',
    'organisation', 'programme', 'sponsored', 'kind', 'ids_only', 'details'];
  v_ids boolean := false;
  v_kind text;
  v_org_filter boolean := false;
  v_org uuid;
  v_programme uuid;
  v_sponsored boolean := false;
  v_sort text;
  v_offset integer := 0;
  v_post_id uuid;
  v_store uuid;
  v_store_package uuid;
  v_make text;
  v_business_type text;
  v_event_state text;
  v_event_order text;
  v_asof timestamptz := statement_timestamp();
  v_after_score numeric;
  v_limit integer := 24;
  v_q text;
  v_terms text[];
  v_term_ids uuid[];
  v_tsquery tsquery;
  v_area text;
  v_category text;
  v_activity text;
  v_province text;
  v_city text;
  v_price_mode text;
  v_condition text;
  v_min bigint;
  v_max bigint;
  v_attrs jsonb := '{}';
  v_contains jsonb := '{}';
  v_ranges jsonb := '[]';
  v_texts jsonb := '[]'::jsonb;
  v_any jsonb := '[]'::jsonb;
  v_details jsonb := '{}'::jsonb;
  v_detail_kind text;
  v_detail_contains jsonb := '{}'::jsonb;
  v_detail_max bigint;
  v_entry text;
  v_all_ages boolean := false;
  v_sleeps integer;
  v_bedrooms integer;
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_signature text;
  v_cursor jsonb;
  v_after_at timestamptz;
  v_after_id uuid;
  f record;
  attr record;
  v_items jsonb;
  v_total bigint;
  v_facets jsonb;
  v_has_more boolean;
begin
  if jsonb_typeof(req) <> 'object' or octet_length(req::text) > 4096 then
    raise exception 'invalid search request' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_object_keys(req) k where k <> all (allowed)) then
    raise exception 'unknown search filter' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_each(req) e where e.key not in ('attributes', 'details', 'limit', 'offset', 'min_price_cents', 'max_price_cents', 'sponsored', 'ids_only')
      and jsonb_typeof(e.value) <> 'string') then
    raise exception 'search filters must be strings' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_each(req) e where e.key in ('sponsored', 'ids_only')
      and jsonb_typeof(e.value) <> 'boolean') then
    raise exception 'sponsored and ids_only must be true or false' using errcode = '22023';
  end if;
  v_ids := coalesce((req->>'ids_only')::boolean, false);

  if req ? 'limit' then
    if jsonb_typeof(req->'limit') <> 'number' or (req->>'limit') !~ '^[0-9]{1,3}$'
      or (req->>'limit')::integer not between 1 and (case when v_ids then 200 else 48 end) then
      raise exception 'limit must be 1 to 48, or 1 to 200 with ids_only' using errcode = '22023';
    end if;
    v_limit := (req->>'limit')::integer;
  end if;

  if req ? 'offset' then
    if jsonb_typeof(req->'offset') <> 'number' or (req->>'offset') !~ '^[0-9]{1,6}$'
      -- 100 pages; an organisation's list is small, so its pages are not capped.
      or ((req->>'offset')::integer > 4800 and not req ? 'organisation') or req ? 'cursor' then
      raise exception 'invalid page offset' using errcode='22023';
    end if;
    v_offset := (req->>'offset')::integer;
  end if;
  if req ? 'post_id' then
    if req->>'post_id' !~* '^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$' then
      raise exception 'invalid post id' using errcode='22023';
    end if;
    v_post_id := (req->>'post_id')::uuid;
  end if;
  -- A business's storefront: the live Market listings of the package it
  -- represents (internal.storefront_package). A business without one has none.
  if req ? 'storefront' then
    if req->>'storefront' !~* '^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$' then
      raise exception 'invalid storefront' using errcode='22023';
    end if;
    v_store := (req->>'storefront')::uuid;
    v_store_package := internal.storefront_package(v_store);
  end if;
  -- A vehicle make, matched exactly (any case); only inside a storefront.
  v_make := req->>'make';
  if v_make is not null and (v_store is null or length(v_make) not between 1 and 80) then
    raise exception 'make filter requires a storefront' using errcode='22023';
  end if;
  v_kind := req->>'kind';
  if v_kind is not null and v_kind not in ('listing','business','event') then
    raise exception 'unknown post kind' using errcode='22023';
  end if;
  -- One listed organisation's supported posts (an unknown or unlisted slug
  -- matches nothing), optionally one of its programmes or its sponsored posts.
  if req ? 'organisation' then
    if req->>'organisation' !~ '^[a-z0-9]+(-[a-z0-9]+)*$' or length(req->>'organisation') > 60 then
      raise exception 'invalid organisation' using errcode='22023';
    end if;
    v_org_filter := true;
    select o.id into v_org from private.organisations o
      where o.slug = req->>'organisation' and internal.organisation_listed(o);
  end if;
  if (req ? 'programme' or req ? 'sponsored') and not v_org_filter then
    raise exception 'programme and sponsored filters require an organisation' using errcode='22023';
  end if;
  if req ? 'programme' then
    if req->>'programme' !~* '^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$' then
      raise exception 'invalid programme' using errcode='22023';
    end if;
    v_programme := (req->>'programme')::uuid;
  end if;
  v_sponsored := coalesce((req->>'sponsored')::boolean, false);
  v_business_type := req->>'business_type';
  if v_business_type is not null and v_business_type not in
    ('mall_store','standalone_shop','home_business','mobile_service','online_only','market_stall') then
    raise exception 'invalid business type' using errcode='22023';
  end if;
  v_event_state := req->>'event_state';
  if v_event_state is not null and v_event_state not in ('active','upcoming','ongoing','ended','all') then
    raise exception 'invalid event state' using errcode='22023';
  end if;
  v_event_order := req->>'event_order';
  if v_event_order is not null and v_event_order not in ('start_asc','end_desc') then
    raise exception 'invalid event order' using errcode='22023';
  end if;
  if (v_event_order is not null or req->>'sort' in ('price_asc','price_desc')) and not(req ? 'offset') then
    raise exception 'this ordering requires page offsets' using errcode='22023';
  end if;

  if req ? 'q' then
    v_q := lower(normalize(req->>'q', NFKC));
    if length(v_q) > 200 then raise exception 'query too long' using errcode = '22023'; end if;
    select array_agg(m[1]) into v_terms from regexp_matches(v_q, '([[:alnum:]]+)', 'g') m;
    if coalesce(cardinality(v_terms), 0) > 8 or exists (select 1 from unnest(v_terms) t where length(t) > 40) then
      raise exception 'too many or too long search terms' using errcode = '22023';
    end if;
    if coalesce(cardinality(v_terms), 0) > 0 then
      -- Any-term query used only for ranking; matching requires every term.
      v_tsquery := to_tsquery('simple', array_to_string(array(select t || ':*' from unnest(v_terms) t), ' | '));
    else
      v_terms := null;
    end if;
  end if;
  v_sort := coalesce(req->>'sort', case when v_terms is null then 'newest' else 'relevance' end);
  if v_sort not in ('relevance', 'newest', 'price_asc', 'price_desc') or (v_sort = 'relevance' and v_terms is null) then
    raise exception 'sort must be relevance (with a query) or newest' using errcode = '22023';
  end if;

  v_area := req->>'area';
  if v_area is not null and v_area not in ('market', 'business', 'tourism_events') then
    raise exception 'unknown area' using errcode = '22023';
  end if;
  v_category := req->>'category';
  if v_category is not null and not exists (select 1 from private.categories c where c.key = v_category
      and (v_area is null or c.area = v_area)) then
    raise exception 'unknown category for this area' using errcode = '22023';
  end if;
  v_activity := req->>'activity';
  if v_activity is not null and (v_category is null or not exists (select 1 from private.category_activities a
      where a.category_key = v_category and a.key = v_activity)) then
    raise exception 'activity requires its category' using errcode = '22023';
  end if;
  v_province := req->>'province';
  if v_province is not null and not exists (select 1 from private.provinces p where p.id = v_province) then
    raise exception 'unknown province' using errcode = '22023';
  end if;
  v_city := req->>'city';
  if v_city is not null and (v_province is null or not exists (select 1 from private.cities c
      where c.id = v_city and c.province_id = v_province)) then
    raise exception 'city requires its province' using errcode = '22023';
  end if;
  v_price_mode := req->>'price_mode';
  v_condition := req->>'condition';
  if v_condition is not null and v_condition not in ('new','like_new','good','fair','for_parts') then
    raise exception 'unknown listing condition' using errcode='22023';
  end if;
  if v_price_mode is not null and v_price_mode not in ('amount', 'free', 'on_request') then
    raise exception 'unknown price mode' using errcode = '22023';
  end if;
  for f in select k, req->k as v from unnest(array['min_price_cents', 'max_price_cents']) k where req ? k loop
    if jsonb_typeof(f.v) <> 'number' or (f.v #>> '{}') !~ '^[0-9]{1,12}$' then
      raise exception 'price bounds must be whole cents' using errcode = '22023';
    end if;
  end loop;
  v_min := (req->>'min_price_cents')::bigint;
  v_max := (req->>'max_price_cents')::bigint;
  if (v_min is not null or v_max is not null) then
    if v_price_mode is distinct from 'amount' then
      raise exception 'price ranges apply to amount prices only' using errcode = '22023';
    end if;
    if v_min > v_max then raise exception 'minimum exceeds maximum' using errcode = '22023'; end if;
  end if;

  if req ? 'attributes' then
    v_attrs := req->'attributes';
    if jsonb_typeof(v_attrs) <> 'object' then raise exception 'attributes must be an object' using errcode = '22023'; end if;
    if v_attrs <> '{}' and v_category is null then
      raise exception 'attribute filters require a category' using errcode = '22023';
    end if;
    if v_condition is not null and v_attrs ? 'condition'
      and v_attrs->>'condition' is distinct from v_condition then
      raise exception 'conflicting condition filters' using errcode='22023';
    end if;
    for attr in select e.key, e.value from jsonb_each(v_attrs) e loop
      select cf.* into f from private.category_fields cf
        where cf.category_key = v_category and cf.key = attr.key and cf.facet_kind is not null;
      if not found then
        -- A text or combobox field (make, brand, colour, ...) is not a facet:
        -- it matches a case-insensitive part of the listing's own value, as
        -- the chosen frontend's search matched it. Listing fields are public.
        select cf.* into f from private.category_fields cf
          where cf.category_key = v_category and cf.key = attr.key and cf.renderer in ('text', 'combobox');
        if not found then raise exception 'unknown attribute filter' using errcode = '22023'; end if;
        if jsonb_typeof(attr.value) <> 'string' or length(btrim(attr.value #>> '{}')) not between 1 and 200 then
          raise exception 'text filter expected' using errcode = '22023';
        end if;
        v_texts := v_texts || jsonb_build_array(jsonb_build_object('key', attr.key,
          'value', lower(btrim(attr.value #>> '{}'))));
        continue;
      end if;
      if f.facet_kind = 'boolean' then
        if jsonb_typeof(attr.value) <> 'boolean' then raise exception 'boolean filter expected' using errcode = '22023'; end if;
        v_contains := v_contains || jsonb_build_object(attr.key, attr.value);
      elsif f.facet_kind = 'contains' and jsonb_typeof(attr.value) = 'array' then
        -- Several ticked options match a listing with any of them, as the
        -- chosen frontend's search matched them.
        if jsonb_array_length(attr.value) not between 1 and 20 or exists(select 1
            from jsonb_array_elements(attr.value) o
            where jsonb_typeof(o) <> 'string' or not coalesce(f.validation->'enum' ? (o #>> '{}')
              or f.validation->'items'->'enum' ? (o #>> '{}'), false)) then
          raise exception 'unknown attribute choice' using errcode = '22023';
        end if;
        v_any := v_any || jsonb_build_array(jsonb_build_object('key', attr.key, 'values', attr.value));
      elsif f.facet_kind in ('choice', 'contains') then
        if jsonb_typeof(attr.value) <> 'string' or not coalesce(f.validation->'enum' ? (attr.value #>> '{}')
            or f.validation->'items'->'enum' ? (attr.value #>> '{}'), false) then
          raise exception 'unknown attribute choice' using errcode = '22023';
        end if;
        v_contains := v_contains || jsonb_build_object(attr.key,
          case when f.facet_kind = 'contains' then jsonb_build_array(attr.value) else attr.value end);
      else
        if jsonb_typeof(attr.value) <> 'object' or exists (select 1 from jsonb_object_keys(attr.value) k where k not in ('min', 'max'))
          or exists (select 1 from jsonb_each(attr.value) b where jsonb_typeof(b.value) <> 'number')
          or (attr.value->>'min')::numeric > (attr.value->>'max')::numeric then
          raise exception 'range filter expected' using errcode = '22023';
        end if;
        v_ranges := v_ranges || jsonb_build_array(jsonb_build_object('key', attr.key,
          'min', attr.value->'min', 'max', attr.value->'max'));
      end if;
    end loop;
  end if;

  -- What a tourism business or an event says about itself: the answers its
  -- public page shows (internal.public_post_presentation_data). A tourism
  -- business answers the questions of its own activity, so that is required.
  if req ? 'details' then
    v_details := req->'details';
    if jsonb_typeof(v_details) <> 'object' then raise exception 'details must be an object' using errcode = '22023'; end if;
    if v_details <> '{}' and not coalesce(v_category = 'events'
        or (v_category = 'tourism_hospitality' and v_activity is not null), false) then
      raise exception 'detail filters require events or a tourism activity' using errcode = '22023';
    end if;
    for attr in select e.key, e.value from jsonb_each(v_details) e loop
      v_detail_kind := case
        when attr.key = 'max_price_cents' then 'price'
        when v_category = 'events' then case
          when attr.key = 'age_restriction' then 'choice'
          when attr.key = 'accessibility' then 'list'
          when attr.key in ('parking_available', 'food_drinks_available') then 'yes'
          when attr.key in ('entry', 'event_date') then attr.key end
        else case
          when attr.key in ('price_unit', 'tgcsa_grading', 'tour_duration', 'difficulty_level', 'visit_duration') then 'choice'
          when attr.key in ('accommodation_types', 'meal_options', 'amenities', 'treatment_types', 'activity_types',
            'services_offered', 'specializations', 'vehicle_types') then 'list'
          when attr.key in ('pets_allowed', 'guided_tours', 'insurance_included', 'delivery_collection') then 'yes'
          when attr.key in ('sleeps', 'bedrooms') then 'least' end
        end;
      if v_detail_kind is null then
        raise exception 'unknown detail filter' using errcode = '22023';
      elsif v_detail_kind = 'choice' then
        if jsonb_typeof(attr.value) <> 'string' or length(attr.value #>> '{}') not between 1 and 80 then
          raise exception 'detail choice expected' using errcode = '22023';
        end if;
        -- The form's blank age answer reads "No restriction", so it is all ages too.
        if attr.key = 'age_restriction' and attr.value #>> '{}' = 'all_ages' then v_all_ages := true;
        else v_detail_contains := v_detail_contains || jsonb_build_object(attr.key, attr.value); end if;
      elsif v_detail_kind = 'list' then
        -- Every option asked for must be offered.
        if jsonb_typeof(attr.value) <> 'array' then raise exception 'detail list expected' using errcode = '22023'; end if;
        if jsonb_array_length(attr.value) not between 1 and 20 or exists (select 1 from jsonb_array_elements(attr.value) o
            where jsonb_typeof(o) <> 'string' or length(o #>> '{}') not between 1 and 80) then
          raise exception 'detail list expected' using errcode = '22023';
        end if;
        v_detail_contains := v_detail_contains || jsonb_build_object(attr.key, attr.value);
      elsif v_detail_kind = 'yes' then
        if attr.value <> 'true' then raise exception 'detail filter must be true' using errcode = '22023'; end if;
        v_detail_contains := v_detail_contains || jsonb_build_object(attr.key, true);
      elsif v_detail_kind = 'least' then
        if jsonb_typeof(attr.value) <> 'number' or (attr.value #>> '{}') !~ '^[1-9][0-9]{0,2}$' then
          raise exception 'detail minimum must be 1 to 999' using errcode = '22023';
        end if;
        if attr.key = 'sleeps' then v_sleeps := (attr.value #>> '{}')::integer;
        else v_bedrooms := (attr.value #>> '{}')::integer; end if;
      elsif v_detail_kind = 'price' then
        if jsonb_typeof(attr.value) <> 'number' or (attr.value #>> '{}') !~ '^[0-9]{1,12}$' then
          raise exception 'price bounds must be whole cents' using errcode = '22023';
        end if;
        v_detail_max := (attr.value #>> '{}')::bigint;
      elsif v_detail_kind = 'entry' then
        if attr.value not in ('"free"', '"paid"') then raise exception 'entry must be free or paid' using errcode = '22023'; end if;
        v_entry := attr.value #>> '{}';
      else
        -- One South African calendar day.
        if jsonb_typeof(attr.value) <> 'string' or (attr.value #>> '{}') !~ '^20[0-9]{2}-[0-9]{2}-[0-9]{2}$' then
          raise exception 'invalid event date' using errcode = '22023';
        end if;
        begin
          v_day_start := (attr.value #>> '{}')::date::timestamp at time zone 'Africa/Johannesburg';
        exception when others then
          raise exception 'invalid event date' using errcode = '22023';
        end;
        v_day_end := v_day_start + interval '24 hours';
      end if;
    end loop;
    if v_detail_contains <> '{}' then
      v_detail_contains := jsonb_build_object(
        case when v_category = 'events' then 'event_details' else 'category_details' end, v_detail_contains);
      -- An owner can type an option on the edit form, in any case.
      v_detail_contains := lower(v_detail_contains::text)::jsonb;
    end if;
  end if;

  -- The cursor is bound to every filter so a page can never continue a different query.
  v_signature := md5((req - 'cursor' - 'limit')::text);
  if req ? 'cursor' then
    begin
      v_cursor := convert_from(decode(translate(req->>'cursor', '-_', '+/'), 'base64'), 'UTF8')::jsonb;
      v_after_at := (v_cursor->>'at')::timestamptz;
      v_after_id := (v_cursor->>'id')::uuid;
      v_asof := (v_cursor->>'asof')::timestamptz;
      v_after_score := (v_cursor->>'score')::numeric;
    exception when others then
      raise exception 'invalid cursor' using errcode = '22023';
    end;
    if v_cursor->>'sig' is distinct from v_signature or v_cursor->>'sort' is distinct from v_sort
      or v_after_at is null or v_after_id is null or v_asof is null
      or (v_sort = 'relevance' and v_after_score is null) then
      raise exception 'cursor does not match this search' using errcode = '22023';
    end if;
  end if;

  -- Resolve text-query candidates via the GIN document and trigram indexes
  -- before reading eligible posts (scoped random_page_cost avoids seq-scan fallback).
  if v_terms is not null then
    v_term_ids := internal.search_text_candidates(v_terms, v_area);
  end if;

  -- Keep only facet and sort keys in the materialized CTE (avoiding temp disk
  -- spills of document/search_text/facets), then fetch full columns for page.
  with matches as materialized (
    select d.post_id, d.category_key, d.published_at, d.price_cents,
      e.starts_at as event_starts_at, e.ends_at as event_ends_at,
      case when v_sort = 'relevance' then round((
        0.75 * (ts_rank(d.document, v_tsquery, 32)
          + coalesce((select avg(extensions.word_similarity(t, d.search_text)) from unnest(v_terms) t), 0)) / 2
        + 0.25 / (1 + greatest(extract(epoch from (v_asof - d.published_at)), 0) / 2592000.0)
      )::numeric, 6) end as score
    from private.post_search_documents d
    join private.public_eligible_posts eligible on eligible.id=d.post_id
    left join private.business_details b on v_business_type is not null and b.post_id=d.post_id
    left join private.event_details e on (v_event_state is not null or v_event_order is not null or v_day_start is not null) and e.post_id=d.post_id
    where d.is_visible
      and (v_term_ids is null or (d.post_id = any(v_term_ids) and eligible.id = any(v_term_ids)))
      and (v_post_id is null or d.post_id=v_post_id)
      and (v_store is null or (d.kind='listing' and exists(select 1 from private.post_activations a
        join private.entitlements c on c.id=a.entitlement_id
        where a.post_id=d.post_id and a.released_at is null and c.package_id=v_store_package)))
      and (v_make is null or exists(select 1 from private.listing_details ld
        where ld.post_id=d.post_id and lower(ld.attributes->>'make')=lower(v_make)))
      and (v_kind is null or d.kind=v_kind)
      -- The organisation's tagged posts in every section: the owner's link
      -- and internal.organisation_tag_visible (the same rule as the tag).
      and (not v_org_filter or (exists(select 1 from private.organisation_affiliations af
        join private.posts op on op.owner_id=af.account_id
        where af.organisation_id=v_org and op.id=d.post_id and af.status='active'
          and (v_programme is null or af.programme_id=v_programme))
        and internal.organisation_tag_visible(d.post_id,v_org)))
      and (not v_sponsored or exists(select 1 from private.post_activations sa
        join private.entitlements se on se.id=sa.entitlement_id and se.source='sponsorship'
        join private.organisation_sponsorships sp on sp.id=se.sponsorship_id
        where sa.post_id=d.post_id and sa.released_at is null and sp.organisation_id=v_org and sp.status='active'
          and sp.starts_at<=statement_timestamp() and sp.ends_at>statement_timestamp()))
      and (v_business_type is null or (d.kind='business' and b.business_type=v_business_type))
      and (v_event_state is null or (d.kind='event' and (
        v_event_state='all'
        or (v_event_state='active' and e.ends_at>=statement_timestamp())
        or (v_event_state='upcoming' and e.starts_at>statement_timestamp())
        or (v_event_state='ongoing' and e.starts_at<=statement_timestamp() and e.ends_at>=statement_timestamp())
        or (v_event_state='ended' and e.ends_at<statement_timestamp()))))
      and d.published_at <= v_asof
      and (d.visible_until is null or d.visible_until > statement_timestamp())

      and (v_area is null or d.area = v_area)
      and (v_activity is null or d.activity_key = v_activity)
      and (v_province is null or d.province_id = v_province)
      and (v_city is null or d.city_id = v_city)
      and (v_price_mode is null or d.price_mode = v_price_mode)
      and (v_condition is null or (d.kind='listing' and d.facets->>'condition'=v_condition))
      and (v_min is null or d.price_cents >= v_min)
      and (v_max is null or d.price_cents <= v_max)
      and (v_contains = '{}' or d.facets @> v_contains)
      and (v_any = '[]' or not exists(select 1 from jsonb_array_elements(v_any) a
        where not exists(select 1 from jsonb_array_elements_text(a->'values') v
          where d.facets->(a->>'key') ? v)))
      and (v_texts = '[]' or exists(select 1 from private.listing_details ld
        where ld.post_id=d.post_id and not exists(select 1 from jsonb_array_elements(v_texts) t
          where strpos(lower(coalesce(ld.attributes->>(t->>'key'), '')), t->>'value') = 0)))
      -- A post that left an answer blank does not match a filter on it.
      and (v_details = '{}' or (d.category_key = v_category and exists (
        select 1 from (select coalesce((select stored.data from private.post_presentations stored
          where stored.post_id = d.post_id), '{}') as data) pp
        cross join lateral (select
          -- The price the page shows: a tourism "from" price, or an event's
          -- cheapest entry or ticket price above zero, else its free entry.
          case when v_category = 'events' then (select coalesce(min(p.cents) filter (where p.cents > 0), min(p.cents))
              from (select case when jsonb_typeof(o.value) = 'number' then (o.value #>> '{}')::numeric end as cents
                from (select pp.data->'ticket_price_cents' as value
                  union all select t.value->'price_cents' from jsonb_array_elements(
                    case when jsonb_typeof(pp.data #> '{event_details,ticket_tiers}') = 'array'
                      then pp.data #> '{event_details,ticket_tiers}' else '[]' end) t) o) p)
            when jsonb_typeof(pp.data #> '{category_details,price_from_cents}') = 'number'
            then (pp.data #>> '{category_details,price_from_cents}')::numeric end as price,
          case when jsonb_typeof(pp.data #> '{category_details,sleeps}') = 'number'
            then (pp.data #>> '{category_details,sleeps}')::numeric end as sleeps,
          case when jsonb_typeof(pp.data #> '{category_details,bedrooms}') = 'number'
            then (pp.data #>> '{category_details,bedrooms}')::numeric end as bedrooms) answer
        where (v_detail_contains = '{}' or lower(jsonb_build_object('category_details', pp.data->'category_details',
            'event_details', pp.data->'event_details')::text)::jsonb @> v_detail_contains)
          and (not v_all_ages or coalesce(pp.data #>> '{event_details,age_restriction}', '') in ('', 'all_ages'))
          and (v_detail_max is null or answer.price <= v_detail_max)
          and (v_entry is null or (v_entry = 'free' and answer.price = 0) or (v_entry = 'paid' and answer.price > 0))
          and (v_sleeps is null or answer.sleeps >= v_sleeps)
          and (v_bedrooms is null or answer.bedrooms >= v_bedrooms))
        and (v_day_start is null or (e.starts_at < v_day_end and e.ends_at > v_day_start))))
      and (v_ranges = '[]' or not exists (
        select 1 from jsonb_array_elements(v_ranges) r
        where not (jsonb_typeof(d.facets->(r->>'key')) = 'number'
          and (r->'min' is null or (d.facets->>(r->>'key'))::numeric >= (r->>'min')::numeric)
          and (r->'max' is null or (d.facets->>(r->>'key'))::numeric <= (r->>'max')::numeric))
      ))
  ),
  scoped as not materialized (
    select * from matches m where v_category is null or m.category_key = v_category
  ),
  page as materialized (
    select s.post_id, s.event_starts_at, s.event_ends_at, s.score
    from scoped s
    where v_after_at is null
      or (v_sort = 'newest' and (s.published_at, s.post_id) < (v_after_at, v_after_id))
      or (v_sort = 'relevance' and (s.score, s.published_at, s.post_id) < (v_after_score, v_after_at, v_after_id))
    order by case when v_sort = 'relevance' then s.score end desc nulls last,
      case when v_event_order='start_asc' then s.event_starts_at end asc nulls last,
      case when v_event_order='end_desc' then s.event_ends_at end desc nulls last,
      case when v_sort='price_asc' then s.price_cents end asc nulls last,
      case when v_sort='price_desc' then s.price_cents end desc nulls last,
      s.published_at desc, s.post_id desc
    limit v_limit + 1 offset v_offset
  )
  select
    (select jsonb_object_agg(x.category_key, x.n)
      from (select m.category_key, count(*) n from matches m group by m.category_key) x),
    (select count(*) from scoped),
    (select coalesce(jsonb_agg(jsonb_build_object('id', d.post_id, 'kind', d.kind, 'area', d.area,
        'category', d.category_key, 'activity', d.activity_key, 'title', d.title, 'summary', d.summary,
        'price_mode', d.price_mode, 'price_cents', d.price_cents::text, 'price_negotiable', d.price_negotiable, 'province', d.province_id,
        'condition', case when d.kind='listing' then d.facets->>'condition' end,
        'city', d.city_id, 'locality', d.locality_label, 'published_at', d.published_at,
        'score', p.score::text)
        order by case when v_sort = 'relevance' then p.score end desc nulls last,
          case when v_event_order='start_asc' then p.event_starts_at end asc nulls last,
          case when v_event_order='end_desc' then p.event_ends_at end desc nulls last,
          case when v_sort='price_asc' then d.price_cents end asc nulls last,
          case when v_sort='price_desc' then d.price_cents end desc nulls last,
          d.published_at desc, d.post_id desc), '[]')
      from page p join private.post_search_documents d on d.post_id = p.post_id),
    (select count(*) > v_limit from page)
  into v_facets, v_total, v_items, v_has_more;
  if v_has_more then
    v_items := v_items - v_limit;
  end if;

  return jsonb_build_object(
    'items', case when v_ids then (select coalesce(jsonb_agg(x.item->'id' order by x.n), '[]')
      from jsonb_array_elements(v_items) with ordinality x(item, n)) else v_items end,
    'sort', v_sort,
    'total', v_total,
    'facets', jsonb_build_object('categories', coalesce(v_facets, '{}')),
    'next_cursor', case when v_has_more and not(req ? 'offset') then
      translate(encode(convert_to(jsonb_build_object('at', v_items->(v_limit - 1)->>'published_at',
        'id', v_items->(v_limit - 1)->>'id', 'score', v_items->(v_limit - 1)->>'score',
        'sort', v_sort, 'asof', v_asof, 'sig', v_signature)::text, 'UTF8'), 'base64'), E'+/\n', '-_')
      end
  );
end;
$function$;
alter function internal.search_posts(jsonb) owner to postgres;
revoke all on function internal.search_posts(jsonb) from public;
grant execute on function internal.search_posts(jsonb) to anon;
grant execute on function internal.search_posts(jsonb) to authenticated;

CREATE OR REPLACE FUNCTION internal.showroom_feed(p_request jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
 SET plan_cache_mode TO 'force_custom_plan'
AS $function$
declare
  req jsonb := coalesce(p_request, '{}'::jsonb);
  v_showroom text;
  v_area text;
  v_province text;
  v_city text;
  v_presentation boolean := false;
  v_frontend boolean := false;
  v_places integer;
  today date := (statement_timestamp() at time zone 'Africa/Johannesburg')::date;
  -- Of every 7 places: 1, 4 and 6 the visitor's city (group 1), 2 and 5 the
  -- rest of the province (group 2), 3 and 7 the rest of South Africa (group 3).
  pattern constant integer[] := array[1, 2, 3, 1, 2, 1, 3];
  q_city uuid[];
  q_province uuid[];
  q_rest uuid[];
  q_new uuid[];
  taken integer[] := array[0, 0, 0];
  chosen uuid[] := '{}'::uuid[];
  g integer;
  h integer;
  picked uuid;
  result jsonb;
begin
  if jsonb_typeof(req) <> 'object' or octet_length(req::text) > 1024 then
    raise exception 'invalid showroom request' using errcode = '22023';
  end if;
  if exists (select 1 from jsonb_each(req) e
      where e.key not in ('showroom', 'province', 'city', 'presentation', 'frontend_presentation')
        or (e.key in ('showroom', 'province', 'city') and jsonb_typeof(e.value) <> 'string')
        or (e.key in ('presentation', 'frontend_presentation') and jsonb_typeof(e.value) <> 'boolean')) then
    raise exception 'unknown showroom filter' using errcode = '22023';
  end if;
  v_presentation := coalesce((req->>'presentation')::boolean, false);
  v_frontend := coalesce((req->>'frontend_presentation')::boolean, false);
  if v_frontend and not v_presentation then
    raise exception 'presentation option required' using errcode = '22023';
  end if;
  v_showroom := coalesce(req->>'showroom', 'home');
  if v_showroom not in ('home', 'business', 'market', 'tourism') then
    raise exception 'unknown showroom' using errcode = '22023';
  end if;
  v_area := case v_showroom when 'business' then 'business' when 'market' then 'market'
    when 'tourism' then 'tourism_events' end;
  v_places := case when v_showroom = 'home' then 15 else 7 end;
  v_province := req->>'province';
  if v_province is not null and not exists (select 1 from private.provinces p where p.id = v_province) then
    raise exception 'unknown province' using errcode = '22023';
  end if;
  v_city := req->>'city';
  if v_city is not null and (v_province is null or not exists (select 1 from private.cities c
      where c.id = v_city and c.province_id = v_province)) then
    raise exception 'city requires its province' using errcode = '22023';
  end if;

  if v_province is null then
    -- Without a visitor province every candidate belongs to the single
    -- all-South-Africa queue (group 3): stream directly into one top-N sort.
    with candidates as materialized (
      select d.post_id, d.published_at
      from private.post_search_documents d
      join private.public_eligible_posts e on e.id = d.post_id
      where d.is_visible and d.published_at <= statement_timestamp()
        and (d.visible_until is null or d.visible_until > statement_timestamp())
        and (v_area is null or d.area = v_area)
    ), shown as materialized (
      select a.post_id, sum(case v_showroom when 'home' then a.showroom_home
          when 'business' then a.showroom_business when 'market' then a.showroom_market
          else a.showroom_tourism end) as n
      from private.post_activity_days a
      where a.day >= today - 6
      group by a.post_id
    ), average as materialized (
      select coalesce((select sum(s.n) from shown s), 0)::double precision
        / nullif((select count(*) from candidates), 0)::double precision as n
    ), fair as materialized (
      select greatest(coalesce(a.n, 1.0::double precision), 1.0::double precision) as share,
        least(coalesce(a.n, 0.0::double precision), 1.0::double precision) as nudge
      from average a
    ), approved_before as (
      select distinct m.post_id
      from private.moderation_log m
      join candidates c on c.post_id = m.post_id
      where c.published_at > statement_timestamp() - interval '72 hours'
        and m.edit_id is null and m.decision = 'approve' and m.decided_at < c.published_at
    ), video_posts as (
      select distinct pm.post_id
      from private.media_objects m
      join private.post_media pm on pm.object_id = m.id
      where (select f.nudge from fair f) > 0.0::double precision
        and m.state = 'ready' and m.kind = 'video'
    ), top_rest as (
      select c.post_id, x.is_new,
        (f.share - seen.n) / f.share
          + case when x.is_new
              then 1.0::double precision - extract(epoch from statement_timestamp() - c.published_at)::double precision / 259200.0::double precision
              else 0.0::double precision end
          + case when f.nudge > 0.0::double precision
              then f.nudge * (case when vp.post_id is not null then 0.15::double precision else 0.0::double precision end
                + least(0.15::double precision, 0.75::double precision * (coalesce(t.likes, 0) + 1)::double precision / (coalesce(t.views, 0) + 20)::double precision))
              else 0.0::double precision end
          + random() * 0.3::double precision as score
      from candidates c
      cross join fair f
      left join shown s on s.post_id = c.post_id
      left join private.post_engagement_totals t on t.post_id = c.post_id
      left join approved_before b on b.post_id = c.post_id
      left join video_posts vp on vp.post_id = c.post_id
      cross join lateral (select least(coalesce(s.n, 0)::double precision, 3.0::double precision * f.share) as n) seen
      cross join lateral (select c.published_at > statement_timestamp() - interval '72 hours'
        and b.post_id is null as is_new) x
      order by score desc, c.post_id
      limit v_places
    )
    select '{}'::uuid[], '{}'::uuid[],
      coalesce(array_agg(r.post_id order by r.score desc, r.post_id), '{}'),
      coalesce(array_agg(r.post_id) filter (where r.is_new), '{}')
    into q_city, q_province, q_rest, q_new
    from top_rest r;
  else
    with candidates as materialized (
      select d.post_id, d.province_id, d.city_id, d.published_at
      from private.post_search_documents d
      join private.public_eligible_posts e on e.id = d.post_id
      where d.is_visible and d.published_at <= statement_timestamp()
        and (d.visible_until is null or d.visible_until > statement_timestamp())
        and (v_area is null or d.area = v_area)
    ), shown as materialized (
      select a.post_id, sum(case v_showroom when 'home' then a.showroom_home
          when 'business' then a.showroom_business when 'market' then a.showroom_market
          else a.showroom_tourism end) as n
      from private.post_activity_days a
      where a.day >= today - 6
      group by a.post_id
    ), average as materialized (
      select coalesce((select sum(s.n) from shown s), 0)::double precision
        / nullif((select count(*) from candidates), 0)::double precision as n
    ), fair as materialized (
      select greatest(coalesce(a.n, 1.0::double precision), 1.0::double precision) as share,
        least(coalesce(a.n, 0.0::double precision), 1.0::double precision) as nudge
      from average a
    ), approved_before as (
      select distinct m.post_id
      from private.moderation_log m
      join candidates c on c.post_id = m.post_id
      where c.published_at > statement_timestamp() - interval '72 hours'
        and m.edit_id is null and m.decision = 'approve' and m.decided_at < c.published_at
    ), video_posts as (
      select distinct pm.post_id
      from private.media_objects m
      join private.post_media pm on pm.object_id = m.id
      where (select f.nudge from fair f) > 0.0::double precision
        and m.state = 'ready' and m.kind = 'video'
    ), scored as materialized (
      select c.post_id, x.is_new,
        case when seen.n > 2.0::double precision * f.share then 3
          when v_city is not null and c.city_id = v_city then 1
          when c.province_id = v_province then 2
          else 3 end as grp,
        (f.share - seen.n) / f.share
          + case when x.is_new
              then 1.0::double precision - extract(epoch from statement_timestamp() - c.published_at)::double precision / 259200.0::double precision
              else 0.0::double precision end
          + case when f.nudge > 0.0::double precision
              then f.nudge * (case when vp.post_id is not null then 0.15::double precision else 0.0::double precision end
                + least(0.15::double precision, 0.75::double precision * (coalesce(t.likes, 0) + 1)::double precision / (coalesce(t.views, 0) + 20)::double precision))
              else 0.0::double precision end
          + random() * 0.3::double precision as score
      from candidates c
      cross join fair f
      left join shown s on s.post_id = c.post_id
      left join private.post_engagement_totals t on t.post_id = c.post_id
      left join approved_before b on b.post_id = c.post_id
      left join video_posts vp on vp.post_id = c.post_id
      cross join lateral (select least(coalesce(s.n, 0)::double precision, 3.0::double precision * f.share) as n) seen
      cross join lateral (select c.published_at > statement_timestamp() - interval '72 hours'
        and b.post_id is null as is_new) x
    ), top_per_group as (
      select t.post_id, t.is_new, t.grp,
        row_number() over (partition by t.grp order by t.score desc, t.post_id) as rn
      from (
        (select s.post_id, s.is_new, s.grp, s.score from scored s
          where v_city is not null and s.grp = 1
          order by s.score desc, s.post_id limit v_places)
        union all
        (select s.post_id, s.is_new, s.grp, s.score from scored s
          where s.grp = 2
          order by s.score desc, s.post_id limit v_places)
        union all
        (select s.post_id, s.is_new, s.grp, s.score from scored s
          where s.grp = 3
          order by s.score desc, s.post_id limit v_places)
      ) t
    )
    select
      coalesce(array_agg(r.post_id order by r.rn) filter (where r.grp = 1), '{}'),
      coalesce(array_agg(r.post_id order by r.rn) filter (where r.grp = 2), '{}'),
      coalesce(array_agg(r.post_id order by r.rn) filter (where r.grp = 3), '{}'),
      coalesce(array_agg(r.post_id) filter (where r.is_new), '{}')
    into q_city, q_province, q_rest, q_new
    from top_per_group r;
  end if;

  for k in 1..v_places loop
    g := pattern[(k - 1) % 7 + 1];
    picked := null;
    -- The place's own group, else the next one along.
    for t in 0..2 loop
      h := (g - 1 + t) % 3 + 1;
      if taken[h] < cardinality(case h when 1 then q_city when 2 then q_province else q_rest end) then
        taken[h] := taken[h] + 1;
        picked := (case h when 1 then q_city when 2 then q_province else q_rest end)[taken[h]];
        exit;
      end if;
    end loop;
    exit when picked is null;
    chosen := chosen || picked;
  end loop;

  select coalesce(jsonb_agg(jsonb_build_object('id', d.post_id, 'kind', d.kind, 'area', d.area,
      'category', d.category_key, 'activity', d.activity_key, 'title', d.title, 'summary', d.summary,
      'price_mode', d.price_mode, 'price_cents', d.price_cents::text, 'price_negotiable', d.price_negotiable,
      'province', d.province_id, 'condition', case when d.kind = 'listing' then d.facets->>'condition' end,
      'city', d.city_id, 'locality', d.locality_label, 'published_at', d.published_at,
      'is_new', d.post_id = any (q_new),
      'preview', jsonb_build_object(
        'image_key', img.object_key,
        'video_key', vid.video_key)
        -- 'video_light' only when the first video's light copy exists (the
        -- website before this update parses the preview strictly).
        || case when vid.has_light then jsonb_build_object('video_light', true) else '{}'::jsonb end)
      || case when v_presentation then jsonb_build_object('presentation', jsonb_build_object(
          'business_type', b.business_type,
          'event_window', case when ev.post_id is not null then jsonb_build_object(
            'starts_at', to_char(ev.starts_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'ends_at', to_char(ev.ends_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
            'timezone', ev.timezone) end
        ) || case when v_frontend then jsonb_build_object('frontend', internal.frontend_post_presentation(d.post_id))
             else '{}'::jsonb end)
        else '{}'::jsonb end
    order by x.place), '[]'::jsonb)
  into result
  from unnest(chosen) with ordinality x(post_id, place)
  join private.post_search_documents d on d.post_id = x.post_id
  left join lateral (
    select m.object_key
    from private.post_media pm
    join private.media_objects m on m.id = pm.object_id
    where pm.post_id = d.post_id and m.state = 'ready' and m.kind = 'image'
    order by (pm.purpose = 'cover') desc, pm.position
    limit 1
  ) img on true
  left join lateral (
    select coalesce(m.converted_key, m.object_key) as video_key,
      (m.light_key is not null) as has_light
    from private.post_media pm
    join private.media_objects m on m.id = pm.object_id
    where pm.post_id = d.post_id and m.state = 'ready' and m.kind = 'video'
    order by pm.position
    limit 1
  ) vid on true
  left join private.business_details b on v_presentation and b.post_id = d.post_id
  left join private.event_details ev on v_presentation and ev.post_id = d.post_id;

  return jsonb_build_object('items', result)
    || case when v_presentation then jsonb_build_object('presentation_contract', 'restored-public-v1')
       else '{}'::jsonb end;
end;
$function$;
alter function internal.showroom_feed(jsonb) owner to postgres;
revoke all on function internal.showroom_feed(jsonb) from public;
grant execute on function internal.showroom_feed(jsonb) to anon;
grant execute on function internal.showroom_feed(jsonb) to authenticated;

commit;
