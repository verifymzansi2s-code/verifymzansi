-- Owner dashboard and My Posts read scaling (capacity model finding 3):
--
-- Previously, internal.restored_owner_dashboard() and
-- internal.list_my_frontend_posts_v2() called internal.post_shown_until()
-- (which invokes internal.slot_chain_end() and internal.slot_chain_paid_end())
-- once per post. Because SQL functions with SET search_path are not inlined
-- and Postgres 17 re-plans nested SQL functions per call, a seller with 250
-- posts spent 366 ms on My Posts and 863 ms on the dashboard. Additionally,
-- media lookups joined owner-first (scanning all 750 owner photos per post)
-- and dashboard paid_plans used OR EXISTS on entitlement_members (scanning
-- all active entitlements and payments).
--
-- This update adds one internal helper with no API grants,
-- internal.owner_posts_shown_until(uuid, uuid[]), which resolves shown_until
-- for an owner's posts in one set-based query covering every slot-chain rule
-- (individual renewal chains, B4 package renewals with capacity check, and
-- package takeover of ended Individual slots). It updates
-- internal.restored_owner_dashboard(), internal.list_my_frontend_posts_v2(),
-- internal.list_my_frontend_posts(), internal.frontend_owner_post(), and
-- internal.frontend_owner_post_v2() to use set-based slot reads, post-first
-- photo lookups, primary-key post lookups, and a UNION for paid_plans.
--
-- Pure read-SQL optimization: no table, index, api command, argument, grant,
-- or response-shape changes. ORDER: apply-first (or anytime; responses are
-- byte-for-byte identical).
begin;
set local lock_timeout='5s';

do $$
declare
  row_check record;
  body text;
begin
  for row_check in select * from (values
    ('internal.restored_owner_dashboard()', '4cb73c7807cd77515c61c0f6035c58f1', '600a83a6c29b31068545622035460b05'),
    ('internal.list_my_frontend_posts_v2(text,text,integer,integer)', '548b7a481eaf20053bb99520b383e170', '2d6560b0aeb49cbfafe8cc7d0a15579f'),
    ('internal.list_my_frontend_posts(text,text,integer,integer)', '988ffa338d5738cc8ed5f416cf0f4713', '8a01f8cc1363fb84cf26870f72bf8bfa'),
    ('internal.frontend_owner_post(uuid,uuid)', 'e30bfe43996087f4ad9fdd0c046db212', '6c3481533d6a4de76be8cf968e7b34d7'),
    ('internal.frontend_owner_post_v2(uuid,uuid)', '86c907f155298df57bc14d63f77f6d83', 'e3f9c5e73460719fcf23e3b2d216a459')
  ) v(sig, reviewed, updated) loop
    select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p where p.oid=to_regprocedure(row_check.sig);
    if body is null or body not in (row_check.reviewed, row_check.updated) then
      raise exception 'owner reads set-based slots precondition: % is not the reviewed body (%)', row_check.sig, coalesce(body, 'absent')
        using errcode='55000';
    end if;
  end loop;
  select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p
    where p.oid=to_regprocedure('internal.owner_posts_shown_until(uuid,uuid[])');
  if body is not null and body <> 'd8959b84f9eb83edfa65a6a06de4d1c9' then
    raise exception 'owner reads set-based slots precondition: internal.owner_posts_shown_until(uuid,uuid[]) has an unexpected body (%)' , body
      using errcode='55000';
  end if;
end$$;

CREATE OR REPLACE FUNCTION internal.owner_posts_shown_until(p_owner uuid, p_post_ids uuid[] DEFAULT NULL::uuid[])
 RETURNS TABLE(post_id uuid, shown_until timestamp with time zone)
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
begin
  return query
  with recursive target_posts as (
    select p.id, p.kind, p.visible_until
    from private.posts p
    where p.owner_id = p_owner
      and ((p_post_ids is null and p.edit_of is null)
           or (p_post_ids is not null and p.id = any(p_post_ids)))
  ),
  active_slots as (
    select tp.id as post_id, a.entitlement_id, e.ends_at, coalesce(e.slot_id, e.id) as chain,
      e.package_id, e.source
    from target_posts tp
    join private.post_activations a on a.post_id = tp.id and a.released_at is null
    join private.entitlements e on e.id = a.entitlement_id and e.status = 'active'
    where tp.kind <> 'event' and tp.visible_until is not null
  ),
  chain_run(entitlement_id, ends_at, chain) as (
    select distinct s.entitlement_id, s.ends_at, s.chain
    from active_slots s
    union all
    select r.entitlement_id, n.ends_at, r.chain
    from chain_run r
    join private.entitlements n
      on n.slot_id = r.chain
     and n.status = 'active'
     and n.starts_at <= r.ends_at
     and n.ends_at > r.ends_at
  ),
  chain_paid as (
    select r.entitlement_id, max(r.ends_at) as chain_end
    from chain_run r
    group by r.entitlement_id
  ),
  pkg_ids as (
    select distinct s.package_id
    from active_slots s
    where s.package_id is not null
  ),
  pkg_post_counts as (
    select pk.package_id, count(a.id)::integer as post_count
    from pkg_ids pk
    left join private.entitlements c on c.package_id = pk.package_id
    left join private.post_activations a on a.entitlement_id = c.id and a.released_at is null
    group by pk.package_id
  ),
  pkg_renewal as (
    select s.entitlement_id, max(n.ends_at) as renewal_end
    from (select distinct s0.entitlement_id, s0.package_id, s0.ends_at
          from active_slots s0 where s0.package_id is not null) s
    join private.entitlements n
      on n.package_id = s.package_id
     and n.status = 'active'
     and n.starts_at <= s.ends_at
     and n.ends_at > s.ends_at
    join pkg_post_counts pc on pc.package_id = s.package_id
    group by s.entitlement_id, pc.post_count
    having sum(n.slot_capacity) >= pc.post_count
  ),
  paid_ends as (
    select s.post_id, s.entitlement_id, s.package_id, s.source,
      greatest(cp.chain_end, pr.renewal_end) as paid_end
    from active_slots s
    join chain_paid cp on cp.entitlement_id = s.entitlement_id
    left join pkg_renewal pr on pr.entitlement_id = s.entitlement_id
  )
  select tp.id as post_id,
    case
      when tp.kind = 'event' or tp.visible_until is null then tp.visible_until
      when pe.entitlement_id is null then tp.visible_until
      when pe.paid_end > statement_timestamp() then pe.paid_end
      when pe.package_id is null and pe.source = 'retail_paid' then
        coalesce(internal.slot_package_takeover_end(pe.entitlement_id), pe.paid_end)
      else pe.paid_end
    end as shown_until
  from target_posts tp
  left join paid_ends pe on pe.post_id = tp.id;
end;
$function$;
alter function internal.owner_posts_shown_until(uuid,uuid[]) owner to postgres;
revoke all on function internal.owner_posts_shown_until(uuid,uuid[]) from public;

CREATE OR REPLACE FUNCTION internal.frontend_owner_post(p_post uuid, p_actor uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
 select jsonb_build_object('id',p.id,'kind',p.kind,'area',p.area,'category',p.category_key,'activity',p.activity_key,
   'status',p.status,'status_reason',p.status_reason,'revision',p.revision,'edit_of',p.edit_of,
   'created_at',p.created_at,'updated_at',p.content_updated_at,'published_at',p.published_at,'expires_at',case when p.status='pending_moderation' then (select f.funded_until from internal.post_funding(p.id) f) else coalesce(internal.post_shown_until(p.id,p.kind,p.visible_until),(select f.funded_until from internal.post_funding(p.id) f)) end,
   'content',jsonb_build_object('title',p.title,'description',p.description,'province_id',p.province_id,'city_id',p.city_id,'locality_label',p.locality_label),
   'listing',case when p.kind='listing' then (select to_jsonb(d)-array['post_id','post_kind'] from private.listing_details d where d.post_id=p.id) end,
   'business_type',(select d.business_type from private.business_details d where d.post_id=p.id),
   'event_window',(select jsonb_build_object('starts_at',e.starts_at,'ends_at',e.ends_at,'timezone',e.timezone) from private.event_details e where e.post_id=p.id),
   'contact_channels',(select channels from private.post_contacts c where c.post_id=p.id),
   'media',coalesce((select jsonb_agg(jsonb_build_object('object_id',m.id,'object_key',m.object_key,'kind',m.kind,'state',m.state,
     'purpose',r.purpose,'position',r.position,'width',m.width,'height',m.height,'focal_x',r.focal_x,'focal_y',r.focal_y) order by r.purpose,r.position)
     from (select r0.object_id,r0.purpose,r0.position,r0.focal_x,r0.focal_y from private.post_media r0 where r0.post_id=p.id offset 0) r
     join lateral (select mo.id,mo.object_key,mo.kind,mo.state,mo.width,mo.height from private.media_objects mo where mo.id=r.object_id and mo.owner_id=p.owner_id offset 0) m on true),'[]'::jsonb),
   'frontend',jsonb_build_object('data',coalesce(pres.data,'{}'::jsonb),'media',coalesce((select jsonb_agg(jsonb_build_object('purpose',r.purpose,'position',r.position,'object_key',m.object_key,
     'width',m.width,'height',m.height) order by r.purpose,r.position)
     from (select r0.object_id,r0.purpose,r0.position from private.post_presentation_media r0 where r0.post_id=p.id offset 0) r
     join lateral (select mo.object_key,mo.width,mo.height from private.media_objects mo where mo.id=r.object_id and mo.owner_id=p.owner_id and mo.state='ready' and mo.kind='image' offset 0) m on true),'[]'::jsonb)),
   'contacts',coalesce(pres.contacts,'{}'::jsonb),
   'pending_edit',(select jsonb_build_object('id',e.id,'status',e.status,'revision',e.revision) from private.posts e where e.edit_of=p.id and e.owner_id=p_actor))
 from (select * from private.posts where id=p_post offset 0) p
 left join private.post_presentations pres on pres.post_id=p.id
 where p.owner_id=p_actor;
$function$;
alter function internal.frontend_owner_post(uuid,uuid) owner to postgres;
revoke all on function internal.frontend_owner_post(uuid,uuid) from public;

CREATE OR REPLACE FUNCTION internal.frontend_owner_post_v2(p_post uuid, p_actor uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  select internal.frontend_owner_post(p.id,p_actor)||jsonb_build_object('deletes_at',p.deletes_at)
  from (select id,owner_id,deletes_at from private.posts where id=p_post offset 0) p where p.owner_id=p_actor;
$function$;
alter function internal.frontend_owner_post_v2(uuid,uuid) owner to postgres;
revoke all on function internal.frontend_owner_post_v2(uuid,uuid) from public;

CREATE OR REPLACE FUNCTION internal.restored_owner_dashboard()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); result jsonb; verification jsonb;
begin
  verification:=internal.get_my_verification_case();
  with owner_shown as materialized (
    select s.post_id, s.shown_until
    from internal.owner_posts_shown_until(actor) s
  )
  select jsonb_build_object(
    'version',1,'account_id',actor,'generated_at',statement_timestamp(),
    'verification',verification,
    'profile_facts',jsonb_build_object(
      'legal_name_locked_at',p.legal_name_locked_at,
      'phone_changed_at',phone.contact_changed_at,
      'phone_verified_at',phone.verified_at,
      'identity_reviewed_at',(select f.reviewed_at from private.accepted_identity_facts f
        where f.owner_id=actor and f.revoked_at is null and f.identity_hmac=internal.current_verified_identity(actor)),
      'location_province',province.label,'location_city',city.label,
      'location_confirmed_at',locality.confirmed_at),
    'counts',(select jsonb_build_object(
      'active_listings',count(*) filter(where posts.kind='listing' and posts.status='live' and s.shown_until>statement_timestamp()),
      'active_events',count(*) filter(where posts.kind='event' and posts.status='live' and posts.visible_until>statement_timestamp()
        and exists(select 1 from private.event_details e where e.post_id=posts.id and e.ends_at>statement_timestamp())),
      'rejected_listings',count(*) filter(where posts.kind='listing' and posts.status='rejected'),
      'pending_listings',count(*) filter(where posts.status='pending_moderation'),
      'expiring_listings',count(*) filter(where posts.kind='listing' and posts.status='live' and s.shown_until>statement_timestamp()
        and s.shown_until<statement_timestamp()+interval '7 days'),
      'expiring_events',count(*) filter(where posts.kind='event' and posts.status='live' and posts.visible_until>statement_timestamp()
        and exists(select 1 from private.event_details e where e.post_id=posts.id and e.ends_at>statement_timestamp()
          and e.ends_at<statement_timestamp()+interval '48 hours')),
      'businesses',count(*) filter(where posts.kind='business' and posts.area='business'),
      'tourism_businesses',count(*) filter(where posts.kind='business' and posts.area='tourism_events'))
      from private.posts posts left join owner_shown s on s.post_id=posts.id
      where posts.owner_id=actor and posts.edit_of is null),
    'unread_leads',(select count(*) from private.enquiries e where e.owner_id=actor and e.status='new'),
    'unread_notifications',(select count(*) from private.notifications n where n.account_id=actor and n.read_at is null),
    'organisation_admin_count',(select count(*) from private.organisation_admins a where a.account_id=actor),
    'posts',coalesce((select jsonb_agg(jsonb_build_object(
      'id',post.id,'title',post.title,'status',post.status,'created_at',post.created_at,
      'updated_at',post.content_updated_at,'expires_at',s.shown_until,
      'area','MZANSI_MARKET','cover_object_key',(select m.object_key
        from (select pm.object_id, pm.purpose, pm.position from private.post_media pm where pm.post_id=post.id offset 0) pm
        join lateral (select mo.object_key from private.media_objects mo
          where mo.id=pm.object_id and mo.owner_id=actor and mo.state='ready' and mo.kind='image' offset 0) m on true
        order by (pm.purpose='cover') desc,pm.position,pm.object_id limit 1)
      ) order by post.content_updated_at desc,post.id desc)
      from (select * from private.posts where owner_id=actor and kind='listing' and edit_of is null
        order by content_updated_at desc,id desc limit 10) post
      left join owner_shown s on s.post_id=post.id),'[]'::jsonb),
    'recent_leads',coalesce((select jsonb_agg(jsonb_build_object(
      'id',e.id,'status',e.status,'message',e.message,'buyer_name',e.buyer_name,
      'created_at',e.created_at,'target_id',e.post_id,'target_type',case when post.kind='event' then 'promotion' else post.kind end,
      'title',post.title) order by e.created_at desc,e.id desc)
      from (select * from private.enquiries where owner_id=actor order by created_at desc,id desc limit 3) e
      left join lateral (select po.kind, po.title from private.posts po where po.id=e.post_id and po.owner_id=actor offset 0) post on true),'[]'::jsonb),
    -- Only actual active retail plans produce a paid-plan label. Trial,
    -- sponsorship and staff grants are never presented as purchased plans.
    'paid_plans',coalesce((select jsonb_agg(jsonb_build_object(
      'id',e.id,'area',case e.area when 'market' then 'MZANSI_MARKET' when 'business' then 'MZANSI_BUSINESS' when 'tourism_events' then 'PROMOTIONS_EVENTS' else null end,
      'label',pay.snapshot->>'label',
      'tier',case when e.slot_capacity>1 then 'enterprise'
        when pay.snapshot->>'duration_days'='180' then 'half_year'
        when pay.snapshot->>'duration_days'='90' then 'quarter'
        when pay.snapshot->>'duration_days'='30' then 'month'
        when pay.snapshot->>'duration_days'='365' then 'year' else null end,
      'status','active') order by e.slot_capacity desc,e.ends_at desc,e.id)
      from (
        select e0.id, e0.area, e0.slot_capacity, e0.ends_at, e0.payment_id
        from private.entitlements e0
        where e0.owner_id=actor and e0.source='retail_paid' and e0.status='active'
          and e0.starts_at<=statement_timestamp() and e0.ends_at>statement_timestamp()
        union
        select e1.id, e1.area, e1.slot_capacity, e1.ends_at, e1.payment_id
        from private.entitlement_members m
        join private.entitlements e1 on e1.id=m.entitlement_id
        where m.member_id=actor and e1.source='retail_paid' and e1.status='active'
          and e1.starts_at<=statement_timestamp() and e1.ends_at>statement_timestamp()
      ) e join private.payments pay on pay.id=e.payment_id),'[]'::jsonb)
    ) into result from private.profiles p
    left join private.verification_phone_proofs phone on phone.owner_id=p.account_id and phone.revoked_at is null
    left join private.verification_localities locality on locality.owner_id=p.account_id
    left join private.provinces province on province.id=locality.province_id
    left join private.cities city on city.id=locality.city_id and city.province_id=locality.province_id
    where p.account_id=actor;
  if result is null then raise exception 'account profile unavailable' using errcode='42501'; end if;
  perform internal.price_draft_actor();
  return result;
end;
$function$;
alter function internal.restored_owner_dashboard() owner to postgres;
revoke all on function internal.restored_owner_dashboard() from public;
grant execute on function internal.restored_owner_dashboard() to authenticated;

CREATE OR REPLACE FUNCTION internal.list_my_frontend_posts_v2(p_kind text, p_area text DEFAULT NULL::text, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor();rows jsonb;total bigint;begin
  if p_kind is null or p_kind not in('listing','business','event') or p_limit is null or p_limit not between 1 and 100
    or p_offset is null or p_offset not between 0 and 100000 or (p_area is not null and p_area not in('market','business','tourism_events')) then
    raise exception 'bounded owner post query required' using errcode='22023'; end if;
  select count(*) into total from private.posts p where owner_id=actor and kind=p_kind and edit_of is null and (p_area is null or area=p_area);
  with page_posts as materialized (
    select p.*
    from private.posts p
    where p.owner_id=actor and p.kind=p_kind and p.edit_of is null and (p_area is null or p.area=p_area)
    order by p.created_at desc, p.id
    limit p_limit offset p_offset
  ),
  shown as (
    select s.post_id, s.shown_until
    from internal.owner_posts_shown_until(actor, array(select pp.id from page_posts pp)) s
  ),
  media_by_post as (
    select r.post_id,
      jsonb_agg(jsonb_build_object(
        'object_id',m.id,'object_key',m.object_key,'kind',m.kind,'state',m.state,
        'purpose',r.purpose,'position',r.position,'width',m.width,'height',m.height,
        'focal_x',r.focal_x,'focal_y',r.focal_y
      ) order by r.purpose,r.position) as media
    from page_posts pp
    join private.post_media r on r.post_id=pp.id
    join lateral (
      select mo.id, mo.object_key, mo.kind, mo.state, mo.width, mo.height
      from private.media_objects mo
      where mo.id=r.object_id and mo.owner_id=pp.owner_id
      offset 0
    ) m on true
    group by r.post_id
  ),
  pres_media_by_post as (
    select r.post_id,
      jsonb_agg(jsonb_build_object(
        'purpose',r.purpose,'position',r.position,'object_key',m.object_key,
        'width',m.width,'height',m.height
      ) order by r.purpose,r.position) as media
    from page_posts pp
    join private.post_presentation_media r on r.post_id=pp.id
    join lateral (
      select mo.object_key, mo.width, mo.height
      from private.media_objects mo
      where mo.id=r.object_id and mo.owner_id=pp.owner_id and mo.state='ready' and mo.kind='image'
      offset 0
    ) m on true
    group by r.post_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',p.id,'kind',p.kind,'area',p.area,'category',p.category_key,'activity',p.activity_key,
    'status',p.status,'status_reason',p.status_reason,'revision',p.revision,'edit_of',p.edit_of,
    'created_at',p.created_at,'updated_at',p.content_updated_at,'published_at',p.published_at,
    'expires_at',case when p.status='pending_moderation' then (select f.funded_until from internal.post_funding(p.id) f)
                      else coalesce(su.shown_until,(select f.funded_until from internal.post_funding(p.id) f)) end,
    'content',jsonb_build_object('title',p.title,'description',p.description,'province_id',p.province_id,'city_id',p.city_id,'locality_label',p.locality_label),
    'listing',case when p.kind='listing' and ld.post_id is not null then to_jsonb(ld)-array['post_id','post_kind'] end,
    'business_type',bd.business_type,
    'event_window',case when ev.post_id is not null then jsonb_build_object('starts_at',ev.starts_at,'ends_at',ev.ends_at,'timezone',ev.timezone) end,
    'contact_channels',pc.channels,
    'media',coalesce(mp.media,'[]'::jsonb),
    'frontend',jsonb_build_object('data',coalesce(pres.data,'{}'::jsonb),'media',coalesce(pmp.media,'[]'::jsonb)),
    'contacts',coalesce(pres.contacts,'{}'::jsonb),
    'pending_edit',case when pe.id is not null then jsonb_build_object('id',pe.id,'status',pe.status,'revision',pe.revision) end,
    'deletes_at',p.deletes_at
  ) order by p.created_at desc,p.id),'[]'::jsonb) into rows
  from page_posts p
  left join shown su on su.post_id=p.id
  left join private.listing_details ld on p.kind='listing' and ld.post_id=p.id
  left join private.business_details bd on bd.post_id=p.id
  left join private.event_details ev on ev.post_id=p.id
  left join private.post_contacts pc on pc.post_id=p.id
  left join media_by_post mp on mp.post_id=p.id
  left join private.post_presentations pres on pres.post_id=p.id
  left join pres_media_by_post pmp on pmp.post_id=p.id
  left join private.posts pe on pe.edit_of=p.id and pe.owner_id=actor;
  perform internal.price_draft_actor();
  return jsonb_build_object('items',rows,'total',total,'limit',p_limit,'offset',p_offset);
end$function$;
alter function internal.list_my_frontend_posts_v2(text,text,integer,integer) owner to postgres;
revoke all on function internal.list_my_frontend_posts_v2(text,text,integer,integer) from public;
grant execute on function internal.list_my_frontend_posts_v2(text,text,integer,integer) to authenticated;

CREATE OR REPLACE FUNCTION internal.list_my_frontend_posts(p_kind text, p_area text DEFAULT NULL::text, p_limit integer DEFAULT 100, p_offset integer DEFAULT 0)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor();rows jsonb;total bigint;begin
  if p_kind is null or p_kind not in('listing','business','event') or p_limit is null or p_limit not between 1 and 100
    or p_offset is null or p_offset not between 0 and 100000 or (p_area is not null and p_area not in('market','business','tourism_events')) then
    raise exception 'bounded owner post query required' using errcode='22023'; end if;
  select count(*) into total from private.posts p where owner_id=actor and kind=p_kind and edit_of is null and (p_area is null or area=p_area);
  with page_posts as materialized (
    select p.*
    from private.posts p
    where p.owner_id=actor and p.kind=p_kind and p.edit_of is null and (p_area is null or p.area=p_area)
    order by p.created_at desc, p.id
    limit p_limit offset p_offset
  ),
  shown as (
    select s.post_id, s.shown_until
    from internal.owner_posts_shown_until(actor, array(select pp.id from page_posts pp)) s
  ),
  media_by_post as (
    select r.post_id,
      jsonb_agg(jsonb_build_object(
        'object_id',m.id,'object_key',m.object_key,'kind',m.kind,'state',m.state,
        'purpose',r.purpose,'position',r.position,'width',m.width,'height',m.height,
        'focal_x',r.focal_x,'focal_y',r.focal_y
      ) order by r.purpose,r.position) as media
    from page_posts pp
    join private.post_media r on r.post_id=pp.id
    join lateral (
      select mo.id, mo.object_key, mo.kind, mo.state, mo.width, mo.height
      from private.media_objects mo
      where mo.id=r.object_id and mo.owner_id=pp.owner_id
      offset 0
    ) m on true
    group by r.post_id
  ),
  pres_media_by_post as (
    select r.post_id,
      jsonb_agg(jsonb_build_object(
        'purpose',r.purpose,'position',r.position,'object_key',m.object_key,
        'width',m.width,'height',m.height
      ) order by r.purpose,r.position) as media
    from page_posts pp
    join private.post_presentation_media r on r.post_id=pp.id
    join lateral (
      select mo.object_key, mo.width, mo.height
      from private.media_objects mo
      where mo.id=r.object_id and mo.owner_id=pp.owner_id and mo.state='ready' and mo.kind='image'
      offset 0
    ) m on true
    group by r.post_id
  )
  select coalesce(jsonb_agg(jsonb_build_object(
    'id',p.id,'kind',p.kind,'area',p.area,'category',p.category_key,'activity',p.activity_key,
    'status',p.status,'status_reason',p.status_reason,'revision',p.revision,'edit_of',p.edit_of,
    'created_at',p.created_at,'updated_at',p.content_updated_at,'published_at',p.published_at,
    'expires_at',case when p.status='pending_moderation' then (select f.funded_until from internal.post_funding(p.id) f)
                      else coalesce(su.shown_until,(select f.funded_until from internal.post_funding(p.id) f)) end,
    'content',jsonb_build_object('title',p.title,'description',p.description,'province_id',p.province_id,'city_id',p.city_id,'locality_label',p.locality_label),
    'listing',case when p.kind='listing' and ld.post_id is not null then to_jsonb(ld)-array['post_id','post_kind'] end,
    'business_type',bd.business_type,
    'event_window',case when ev.post_id is not null then jsonb_build_object('starts_at',ev.starts_at,'ends_at',ev.ends_at,'timezone',ev.timezone) end,
    'contact_channels',pc.channels,
    'media',coalesce(mp.media,'[]'::jsonb),
    'frontend',jsonb_build_object('data',coalesce(pres.data,'{}'::jsonb),'media',coalesce(pmp.media,'[]'::jsonb)),
    'contacts',coalesce(pres.contacts,'{}'::jsonb),
    'pending_edit',case when pe.id is not null then jsonb_build_object('id',pe.id,'status',pe.status,'revision',pe.revision) end
  ) order by p.created_at desc,p.id),'[]'::jsonb) into rows
  from page_posts p
  left join shown su on su.post_id=p.id
  left join private.listing_details ld on p.kind='listing' and ld.post_id=p.id
  left join private.business_details bd on bd.post_id=p.id
  left join private.event_details ev on ev.post_id=p.id
  left join private.post_contacts pc on pc.post_id=p.id
  left join media_by_post mp on mp.post_id=p.id
  left join private.post_presentations pres on pres.post_id=p.id
  left join pres_media_by_post pmp on pmp.post_id=p.id
  left join private.posts pe on pe.edit_of=p.id and pe.owner_id=actor;
  perform internal.price_draft_actor();
  return jsonb_build_object('items',rows,'total',total,'limit',p_limit,'offset',p_offset);
end$function$;
alter function internal.list_my_frontend_posts(text,text,integer,integer) owner to postgres;
revoke all on function internal.list_my_frontend_posts(text,text,integer,integer) from public;
grant execute on function internal.list_my_frontend_posts(text,text,integer,integer) to authenticated;

commit;
