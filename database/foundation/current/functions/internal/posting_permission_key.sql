-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_permission_key(p_owner uuid, p_post uuid)
 RETURNS text
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  -- An accepted ID review always comes first, whatever the post. Otherwise a
  -- running approval on an open route, while the account, phone, area and (for
  -- a company) sign-in email are still the ones checked, the person of a shop
  -- is confirmed and nothing holds the approval (internal.posting_route_held). Company posts get no
  -- key here. A shop's post must be the owner's own, in the Business area, in
  -- the approved city, of a shop type everywhere it names one, serve customers
  -- at the shop (delivery may be added), and offer no other phone number than
  -- the checked one. Of a post with an edit copy only the owner, kind, area
  -- and city count here: the copy must meet every rule, and so must the post
  -- itself once the copy is applied to it.
  select coalesce(internal.current_verified_identity(p_owner),(
    select r.route_key from private.posting_route_permissions r
    where r.owner_id=p_owner and internal.posting_route_mode(r.route) in ('existing_only','on')
      and r.ended_at is null and r.stopped_at is null and r.paused_at is null
      and r.granted_at<=clock_timestamp() and r.expires_at>clock_timestamp()
      and (r.route<>'shop_visit' or exists(select 1 from private.posting_route_identities i
        where i.permission_id=r.id and i.owner_id=r.owner_id and i.corrected_at is null))
      -- Nobody in both groups: an ID accepted since ends the use of the approval,
      -- also when that ID ends later.
      and not exists(select 1 from private.accepted_identity_facts f where f.owner_id=r.owner_id
        and (f.revoked_at is null or f.revoked_at>=r.granted_at))
      and not internal.posting_route_held(r.id)
      and exists(select 1 from private.current_account_access a where a.id=p_owner)
      and exists(select 1 from private.verification_phone_proofs h where h.owner_id=p_owner and h.revoked_at is null
        and h.phone=r.phone)
      and exists(select 1 from private.verification_localities l where l.owner_id=p_owner)
      and (r.route='shop_visit' or exists(select 1 from auth.users u where u.id=p_owner
        and u.email_confirmed_at is not null and lower(u.email)=r.sign_in_email))
      and (p_post is null or (r.route='shop_visit' and coalesce((
        select bool_and(coalesce(p.owner_id=p_owner and p.kind='business' and p.area='business' and p.city_id=r.city_id
            and (p.id<>p_post or (d.business_type in ('standalone_shop','mall_store')
              and coalesce(s.data#>>'{business_details,type}',d.business_type)=d.business_type
              and (access.how is null or (access.how->>'premises'=d.business_type
                and access.how->'methods' @> '["visit"]' and not access.how->'methods' @> '["travel"]' and coalesce(access.how->>'nationwide','false')='false'
                and coalesce(access.how->>'serviceAreas','') !~ '[^[:space:],]'))
              and coalesce(jsonb_typeof(s.data->'service_areas'),'null')='null'
              and not coalesce(s.data->'delivery_options' @> '["nationwide"]',false)
              -- The numbers stored for Call and WhatsApp.
              and not exists(select 1 from jsonb_each_text(s.contacts) c where c.key<>'custom' and c.value<>''
                and case when regexp_replace(c.value,'[ ()-]','','g') ~ '^(0|27|[+]27)[1-9][0-9]{8}$'
                  then '+27'||right(regexp_replace(c.value,'[ ()-]','','g'),9) end is distinct from r.phone)
              -- Every text of the post: no other number and no link to a chat.
              and not exists(select 1
                from (select p.title union all select p.description union all select p.locality_label
                  -- Texts and the names they are stored under: the name of a link
                  -- is shown with it. Coordinates in South Africa and the place
                  -- codes of a map link are not text; the photo lists hold
                  -- addresses of uploads.
                  union all select case when e.key='map_directions'
                      then regexp_replace(t#>>'{}','(?<![0-9.])-?[1-3][0-9][.][0-9]+|0x[0-9a-f]+:0x[0-9a-f]+|[?&](?:cid|query_place_id)=[0-9a-z_-]+'
                        '|(?<![a-z])place_id:(?![0-9])[0-9a-z_-]+|openstreetmap[.]org/(?:node|way|relation)/[0-9]+|(?:/|%2f)g(?:/|%2f)1[0-9a-z_]+','x','gi') else t#>>'{}' end
                    from jsonb_each(s.data) e cross join lateral (select
                      case when jsonb_typeof(e.value)='object' and e.key in ('business_details','category_details')
                        then e.value-array['mall_photos','venue_photos'] else e.value end as v) kept
                      cross join lateral (select jsonb_path_query(kept.v,'strict $.** ? (@.type()=="string")')
                        union all select jsonb_path_query(kept.v,'strict $.** ? (@.type()=="object").keyvalue().key')) x(t)
                ) typed(t)
                -- One spelling of every letter, digit and dot, without invisible
                -- characters; never more than is read below.
                cross join lateral (select left(regexp_replace(regexp_replace(lower(normalize(regexp_replace(typed.t,
                    '[\u00AD\u034F\u061C\u180E\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFE00-\uFE0F\uFEFF]','','g'),NFKC)),
                  '\u3002|%e3%80%82|%ef%bc%8e|%ef%bd%a1','.','g'),'%(?:25)+(?=[0-9a-f]{2})','%','g'),10001) as t) plain
                -- As written, and with the encoded characters of a link decoded.
                cross join lateral (select plain.t union select string_agg(case when c[1] ~ '^%[2-7][0-9a-f]$'
                      then lower(chr(get_byte(decode(right(c[1],2),'hex'),0))) else c[1] end,'' order by n)
                    from regexp_matches(regexp_replace(plain.t,'%ef%bc%9([0-9])','\1','g'),'%[2-7][0-9a-f]|[^%]+|%','g')
                      with ordinality m(c,n) where plain.t ~ '%[2-7e]') said
                -- Opening hours, dates and company registration numbers are taken
                -- out; what stands between two digits becomes one space, or one
                -- plus sign.
                cross join lateral (select regexp_replace(regexp_replace(regexp_replace(regexp_replace(regexp_replace(said.t,
                  '(?<![0-9])(?:19|20)[0-9]{2}/[0-9]{6}/[0-9]{2}(?![0-9])','x','g'),
                  '(?<![0-9][^0-9a-z]{0,3})(?:(?:[01]?[0-9]|2[0-4])[:.h]?[0-5][05]'
                  ' ?(?:[-\u2010-\u2015]|to|until|till) ?(?:[01]?[0-9]|2[0-4])[:.h]?[0-5][05]'
                  '|[0-3]?[0-9][/.-][01]?[0-9][/.-](?:19|20)[0-9]{2}|(?:19|20)[0-9]{2}[/.-][01]?[0-9][/.-][0-3]?[0-9])'
                  '(?![0-9]|:[0-9]|[^0-9a-z]*[0-9][^0-9a-z]*[0-9](?![0-9]|[/:.h][0-9]|[^0-9a-z]{0,2}[a-z]{3}))',
                  'x','g'),'(?<=[0-9])[+](?![0-9(])',' ','g'),'[^0-9a-z+]+',' ','g'),' ?(?:[+] ?)+','+','g') as t) digits
                where length(plain.t)>10000
                  or said.t ~ '\m(?:wa[.]me|wa[.]link|whatsapp[.]com|t[.]me|telegram[.](?:me|org|dog)|signal[.](?:me|group|org)'
                    '|m[.]me|messenger[.]com|viber[.]com|line[.]me|lin[.]ee|discord[.](?:gg|com)|discordapp[.]com'
                    '|skype[.]com|wechat[.]com|weixin[.]qq[.]com|kik[.]me|imo[.]im|threema[.]id|zalo[.]me)\M'
                    '|\m(?:whatsapp|tg|sgnl|viber|skype)://?'
                  or digits.t ~ '[+](?!2[ +]?7)[1-9](?:[ +]?[0-9]){8}'
                    '|(?<![0-9])00(?!2[ +]?7)[1-9](?:[ +]?[0-9]){7}'
                    '|(?<![0-9][ +]?)00[ +](?!2[ +]?7)[1-9](?:[ +]?[0-9]){7}'
                  -- Without 0 or 27 in front: a mobile number, together, as 82 000 0000 or as 82 000 00 00.
                  or exists(select 1 from regexp_matches(digits.t,
                      '(?:(?<![0-9])(?:00[ +]?)?2[ +]?7[ +]?|(?<![0-9])0[ +]?)([1-9](?:[ +]?[0-9]){8})(?![0-9])'
                      '|(?<![0-9]|\mr ?)((?:6[0-9]|7[1-46-9]|8[1-4])(?:[ +]?[0-9]{3}[ +]?[0-9]{4}|[ +][0-9]{3}[ +][0-9]{2}[ +][0-9]{2}))(?![0-9])','g') n(found)
                    where '+27'||regexp_replace(coalesce(n.found[1],n.found[2]),'[^0-9]','','g') is distinct from r.phone))))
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
