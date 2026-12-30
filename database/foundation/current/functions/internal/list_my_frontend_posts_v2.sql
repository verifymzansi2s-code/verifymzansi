-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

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
