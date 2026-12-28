-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_permission_key(p_owner uuid, p_post uuid)
 RETURNS text
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  -- An accepted ID review always comes first, whatever the post. Otherwise a
  -- running approval on an open route, while the account, phone, area and (for
  -- a company) sign-in email are still the ones checked. Company posts get no
  -- key here. A shop's post must be the owner's own, in the Business area, in
  -- the approved city, of a shop type everywhere it names one, and offer no
  -- other phone number than the checked one. An edit copy must meet all of
  -- this, and so must the post it edits.
  select coalesce(internal.current_verified_identity(p_owner),(
    select r.route_key from private.posting_route_permissions r
    where r.owner_id=p_owner and internal.posting_route_mode(r.route) in ('existing_only','on')
      and r.ended_at is null and r.stopped_at is null and r.paused_at is null
      and r.granted_at<=clock_timestamp() and r.expires_at>clock_timestamp()
      and exists(select 1 from private.current_account_access a where a.id=p_owner)
      and exists(select 1 from private.verification_phone_proofs h where h.owner_id=p_owner and h.revoked_at is null
        and h.phone=r.phone)
      and exists(select 1 from private.verification_localities l where l.owner_id=p_owner)
      and (r.route='shop_visit' or exists(select 1 from auth.users u where u.id=p_owner
        and u.email_confirmed_at is not null and lower(u.email)=r.sign_in_email))
      and (p_post is null or (r.route='shop_visit' and coalesce((
        select bool_and(coalesce(p.owner_id=p_owner and p.kind='business' and p.area='business' and p.city_id=r.city_id
            and d.business_type in ('standalone_shop','mall_store')
            and coalesce(s.data#>>'{business_details,type}',d.business_type)=d.business_type
            and (access.how is null or (access.how->>'premises'=d.business_type and access.how->'methods' @> '["visit"]'))
            -- The numbers stored for Call and WhatsApp, WhatsApp links, and
            -- numbers typed in the name or the description.
            and not exists(select 1 from jsonb_each_text(s.contacts) c where c.key<>'custom' and c.value<>''
              and case when regexp_replace(c.value,'[ ()-]','','g') ~ '^(0|27|[+]27)[1-9][0-9]{8}$'
                then '+27'||right(regexp_replace(c.value,'[ ()-]','','g'),9) end is distinct from r.phone)
            and concat_ws(' ',p.title,p.description,s.data::text) !~* '\m(wa[.]me|wa[.]link|whatsapp[.]com)\M'
            and not exists(select 1 from regexp_matches(concat_ws(' ',p.title,p.description),
                '(?<![0-9])(?:(?:[+]|00)?27|0)[ \u00A0()-]*([1-9](?:[ \u00A0()-]*[0-9]){8})(?![0-9])','g') n(typed)
              where '+27'||regexp_replace(n.typed[1],'[^0-9]','','g')<>r.phone)
          ,false))
        from private.posts p
          left join private.business_details d on d.post_id=p.id
          left join private.post_presentations s on s.post_id=p.id
          cross join lateral (select nullif(s.data#>'{category_details,customer_access}','null'::jsonb) as how) access
        where p.id=p_post or p.id=(select copy.edit_of from private.posts copy where copy.id=p_post)
      ),false)))));
$function$;
alter function internal.posting_permission_key(uuid,uuid) owner to postgres;
revoke all on function internal.posting_permission_key(uuid,uuid) from public;
