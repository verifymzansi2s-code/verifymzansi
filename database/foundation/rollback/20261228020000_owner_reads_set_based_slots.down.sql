-- Reviewed rollback for updates/20261228020000_owner_reads_set_based_slots.sql.
-- Not part of the replay. Run it only if that update must be undone, after the
-- owner has decided so; prefer a forward fix.
-- It refuses (55000) unless all six functions have the update's bodies, drops
-- internal.owner_posts_shown_until(uuid,uuid[]), and restores the five
-- earlier function bodies byte for byte.
begin;
set local lock_timeout='5s';

do $$
declare body record;
begin
  for body in select * from (values
    ('internal.owner_posts_shown_until(uuid,uuid[])', 'd8959b84f9eb83edfa65a6a06de4d1c9'),
    ('internal.restored_owner_dashboard()', '600a83a6c29b31068545622035460b05'),
    ('internal.list_my_frontend_posts_v2(text,text,integer,integer)', '2d6560b0aeb49cbfafe8cc7d0a15579f'),
    ('internal.list_my_frontend_posts(text,text,integer,integer)', '8a01f8cc1363fb84cf26870f72bf8bfa'),
    ('internal.frontend_owner_post(uuid,uuid)', '6c3481533d6a4de76be8cf968e7b34d7'),
    ('internal.frontend_owner_post_v2(uuid,uuid)', 'e3f9c5e73460719fcf23e3b2d216a459')
  ) v(sig, applied) loop
    if (select md5(replace(prosrc,E'\r\n',E'\n')) from pg_proc where oid=to_regprocedure(body.sig)) is distinct from body.applied then
      raise exception 'owner reads set-based slots rollback precondition: % is not the update''s body', body.sig using errcode='55000';
    end if;
  end loop;
end$$;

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
     from private.post_media r join private.media_objects m on m.id=r.object_id and m.owner_id=p.owner_id where r.post_id=p.id),'[]'::jsonb),
   'frontend',jsonb_set(internal.frontend_post_presentation(p.id),'{data}',coalesce((select data from private.post_presentations where post_id=p.id),'{}'::jsonb)),
   'contacts',coalesce((select contacts from private.post_presentations where post_id=p.id),'{}'::jsonb),
   'pending_edit',(select jsonb_build_object('id',e.id,'status',e.status,'revision',e.revision) from private.posts e where e.edit_of=p.id and e.owner_id=p_actor))
 from private.posts p where p.id=p_post and p.owner_id=p_actor;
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
  from private.posts p where p.id=p_post and p.owner_id=p_actor;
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
      'active_listings',count(*) filter(where kind='listing' and status='live' and s.shown_until>statement_timestamp()),
      'active_events',count(*) filter(where kind='event' and status='live' and visible_until>statement_timestamp()
        and exists(select 1 from private.event_details e where e.post_id=posts.id and e.ends_at>statement_timestamp())),
      'rejected_listings',count(*) filter(where kind='listing' and status='rejected'),
      'pending_listings',count(*) filter(where status='pending_moderation'),
      'expiring_listings',count(*) filter(where kind='listing' and status='live' and s.shown_until>statement_timestamp()
        and s.shown_until<statement_timestamp()+interval '7 days'),
      'expiring_events',count(*) filter(where kind='event' and status='live' and visible_until>statement_timestamp()
        and exists(select 1 from private.event_details e where e.post_id=posts.id and e.ends_at>statement_timestamp()
          and e.ends_at<statement_timestamp()+interval '48 hours')),
      'businesses',count(*) filter(where kind='business' and area='business'),
      'tourism_businesses',count(*) filter(where kind='business' and area='tourism_events'))
      from private.posts posts cross join lateral (select internal.post_shown_until(posts.id,posts.kind,posts.visible_until) as shown_until) s
      where owner_id=actor and edit_of is null),
    'unread_leads',(select count(*) from private.enquiries e where e.owner_id=actor and e.status='new'),
    'unread_notifications',(select count(*) from private.notifications n where n.account_id=actor and n.read_at is null),
    'organisation_admin_count',(select count(*) from private.organisation_admins a where a.account_id=actor),
    'posts',coalesce((select jsonb_agg(jsonb_build_object(
      'id',post.id,'title',post.title,'status',post.status,'created_at',post.created_at,
      'updated_at',post.content_updated_at,'expires_at',internal.post_shown_until(post.id,post.kind,post.visible_until),
      'area','MZANSI_MARKET','cover_object_key',(select m.object_key from private.post_media pm
        join private.media_objects m on m.id=pm.object_id
        where pm.post_id=post.id and m.owner_id=actor and m.state='ready' and m.kind='image'
        order by (pm.purpose='cover') desc,pm.position,pm.object_id limit 1)
      ) order by post.content_updated_at desc,post.id desc)
      from (select * from private.posts where owner_id=actor and kind='listing' and edit_of is null
        order by content_updated_at desc,id desc limit 10) post),'[]'::jsonb),
    'recent_leads',coalesce((select jsonb_agg(jsonb_build_object(
      'id',e.id,'status',e.status,'message',e.message,'buyer_name',e.buyer_name,
      'created_at',e.created_at,'target_id',e.post_id,'target_type',case when post.kind='event' then 'promotion' else post.kind end,
      'title',post.title) order by e.created_at desc,e.id desc)
      from (select * from private.enquiries where owner_id=actor order by created_at desc,id desc limit 3) e
      left join private.posts post on post.id=e.post_id and post.owner_id=actor),'[]'::jsonb),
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
      from private.entitlements e join private.payments pay on pay.id=e.payment_id
      where e.source='retail_paid' and e.status='active' and e.starts_at<=statement_timestamp() and e.ends_at>statement_timestamp()
        and (e.owner_id=actor or exists(select 1 from private.entitlement_members m where m.entitlement_id=e.id and m.member_id=actor))),'[]'::jsonb)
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
  select coalesce(jsonb_agg(internal.frontend_owner_post_v2(p.id,actor) order by p.created_at desc,p.id),'[]'::jsonb) into rows
    from (select id,created_at from private.posts where owner_id=actor and kind=p_kind and edit_of is null and (p_area is null or area=p_area)
      order by created_at desc,id limit p_limit offset p_offset) p;
  perform internal.price_draft_actor();return jsonb_build_object('items',rows,'total',total,'limit',p_limit,'offset',p_offset);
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
  select coalesce(jsonb_agg(internal.frontend_owner_post(p.id,actor) order by p.created_at desc,p.id),'[]'::jsonb) into rows
    from (select id,created_at from private.posts where owner_id=actor and kind=p_kind and edit_of is null and (p_area is null or area=p_area)
      order by created_at desc,id limit p_limit offset p_offset) p;
  perform internal.price_draft_actor();return jsonb_build_object('items',rows,'total',total,'limit',p_limit,'offset',p_offset);
end$function$;
alter function internal.list_my_frontend_posts(text,text,integer,integer) owner to postgres;
revoke all on function internal.list_my_frontend_posts(text,text,integer,integer) from public;
grant execute on function internal.list_my_frontend_posts(text,text,integer,integer) to authenticated;

drop function internal.owner_posts_shown_until(uuid,uuid[]);

commit;
