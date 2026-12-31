-- Posting routes, the posting check (27 December 2026): every check that asks
-- "may this account post?" now also accepts a running approval on an open
-- posting route (20261226024500_posting_route_base.sql). Both routes are still
-- off, no other setting can be stored, and nobody's right to post changes.
--
-- Four replaced bodies; no table, command, argument, result field or grant
-- changes.
-- 1. internal.posting_permission_key(owner, post): an accepted ID review comes
--    first, as before. For an approval with a post it now asks more: the post
--    is in the Business area; its business type, and every other place where it
--    says how customers are served, names a shop (standalone_shop or
--    mall_store); customers are served at the shop, with or without delivery,
--    not elsewhere, in service areas or nationwide; and it offers no other
--    phone number than the checked one, not as a Call or WhatsApp number and not
--    in any text of the post, and no link to a chat. An edit copy must meet
--    every rule; the post it edits, until the copy is applied to it, only those
--    about its owner, kind, area and city. Posts of the company route still get
--    no key.
-- 2. internal.assert_posting_verification_ready(post, staff): asks that key for
--    the post's owner and the post. Sending a post or an edit, applying an
--    edit, approving and putting back online all pass here. The error code,
--    message and detail are the same.
-- 3. internal.get_owner_verification_readiness(): asks that key without a post.
--    Its three fields are the same.
-- 4. internal.release_frontend_content_hold(hold, version, reason): puts a post
--    back online only with that key for the post.
--
-- ORDER: after 20261226024500_posting_route_base.sql; apply first, then merge.
-- The live website works with it unchanged.
-- It refuses with 55000 unless the four functions all have their reviewed
-- bodies (or all this update's own), and internal.current_verified_identity and
-- internal.posting_route_mode their reviewed ones, each with the reviewed
-- owner, security mode, volatility, search path and grants. The first run also
-- needs both checks that allow only "off". So it may be run again, but never
-- over a later change. It holds the four functions while it runs: a change to
-- one of them at the same moment stops one of the two with an error.
-- Read-only preflight: ../preflight/20261231002500_posting_route_gate.check.sql.
-- Rollback: ../rollback/20261231002500_posting_route_gate.down.sql.
begin;
-- Never wait more than 5 seconds for anything this update needs.
set local lock_timeout='5s';

do $$
declare fn record; body text; replaced integer:=0; own integer:=0;
begin
  -- Hold the four functions until the end: this rewrites each one's catalogue
  -- row with the setting it already has, so another transaction that replaces
  -- one of them waits or stops, and what is checked below is what is replaced.
  for fn in select to_regprocedure(v.signature) as signature from (values
      ('internal.posting_permission_key(uuid,uuid)'),
      ('internal.assert_posting_verification_ready(uuid,boolean)'),
      ('internal.get_owner_verification_readiness()'),
      ('internal.release_frontend_content_hold(uuid,integer,text)')
    ) v(signature) where to_regprocedure(v.signature) is not null loop
    if (select p.proisstrict from pg_proc p where p.oid=fn.signature) then
      raise exception 'posting route gate precondition: the settings or grants of % were changed',fn.signature using errcode='55000';
    end if;
    execute format('alter function %s called on null input',fn.signature);
  end loop;
  for fn in select * from (values
      ('internal.posting_permission_key(uuid,uuid)','fc183bc653418c022105aee875f664b3','ee441ba79668a66eaae5900c597001d9',false,false),
      ('internal.assert_posting_verification_ready(uuid,boolean)','45e28fa96d190f50aa15b1a106685680','757b549981a9a93dec929c81c890ef2b',false,false),
      ('internal.get_owner_verification_readiness()','59e8fdc69424e8aded2604ec92979f6c','961a48161dafda3327c51652257eaae9',true,true),
      ('internal.release_frontend_content_hold(uuid,integer,text)','c975e7b75ad113c28018d36477c953f7','099c9915eee1b29047add1d253953ef2',true,false),
      ('internal.current_verified_identity(uuid)','21ddcbe302db51a56431583aedae6957',null,false,false),
      ('internal.posting_route_mode(text)','7f16f23615938c078778aa959ae84131',null,false,false)
    ) v(signature,reviewed,applied,definer,members) loop
    select md5(replace(p.prosrc,E'\r\n',E'\n')) into body from pg_proc p where p.oid=to_regprocedure(fn.signature);
    if body is null or (body<>fn.reviewed and body is distinct from fn.applied) then
      raise exception 'posting route gate precondition: % is not the reviewed body (%)',fn.signature,coalesce(body,'missing')
        using errcode='55000';
    end if;
    if fn.applied is not null then
      replaced:=replaced+1;
      own:=own+(body=fn.applied)::integer;
    end if;
    -- "create or replace" and the grants below would put these back silently.
    if not exists(select 1 from pg_proc p where p.oid=to_regprocedure(fn.signature)
        and pg_get_userbyid(p.proowner)='postgres' and p.prosecdef=fn.definer and not p.proisstrict
        and p.provolatile=case fn.signature when 'internal.posting_route_mode(text)' then 's' else 'v' end
        and p.proconfig=array['search_path=pg_catalog'])
      or exists(select 1 from (values('anon'),('authenticated'),('service_role')) r(role)
        where has_function_privilege(r.role,to_regprocedure(fn.signature),'execute')
          <> (fn.members and r.role='authenticated')
          or has_function_privilege(r.role,to_regprocedure(fn.signature),'execute with grant option')) then
      raise exception 'posting route gate precondition: the settings or grants of % were changed',fn.signature
        using errcode='55000';
    end if;
  end loop;
  if own not in (0,replaced) then
    raise exception 'posting route gate precondition: % of % functions have this update''s body',own,replaced
      using errcode='55000';
  end if;
  if own=0 and (select count(*) from (values
        ('private.posting_route_settings','posting_route_settings_mode_check','CHECK ((mode = ''off''::text))'),
        ('private.posting_route_mode_events','posting_route_mode_events_to_mode_check','CHECK ((to_mode = ''off''::text))')
      ) v(name,constraint_name,definition)
      join pg_constraint c on c.conrelid=to_regclass(v.name) and c.conname=v.constraint_name
        and c.convalidated and pg_get_constraintdef(c.oid)=v.definition)<>2 then
    raise exception 'posting route gate precondition: a check that allows only off was replaced' using errcode='55000';
  end if;
end$$;

CREATE OR REPLACE FUNCTION internal.posting_permission_key(p_owner uuid, p_post uuid)
 RETURNS text
 LANGUAGE sql
 SET search_path TO 'pg_catalog'
AS $function$
  -- An accepted ID review always comes first, whatever the post. Otherwise a
  -- running approval on an open route, while the account, phone, area and (for
  -- a company) sign-in email are still the ones checked. Company posts get no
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
revoke all on function internal.posting_permission_key(uuid,uuid) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.assert_posting_verification_ready(p_post_id uuid, p_staff boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid; owner uuid; ready boolean;
begin
  if p_staff is null then raise exception 'caller context required' using errcode='22023'; end if;
  actor:=case when p_staff then internal.staff_actor('post:moderate') else internal.price_draft_actor() end;
  select p.owner_id into owner from private.posts p where p.id=p_post_id;
  -- An accepted ID review, or a running approval that covers this post.
  ready:=internal.posting_permission_key(owner,p_post_id) is not null;
  -- No new verification/evidence locks beneath post/media locks. Read canonical
  -- current facts and rederive the real caller before a data-dependent refusal.
  actor:=case when p_staff then internal.staff_actor('post:moderate') else internal.price_draft_actor() end;
  if owner is null then raise exception 'post unavailable' using errcode='22023'; end if;
  -- Staff never publish their own post, except in single-administrator mode
  -- (internal.queue_conflict).
  if (not p_staff and owner<>actor) or (p_staff and internal.queue_conflict(actor, p_post_id, null)) then
    raise exception 'caller cannot publish this post' using errcode='42501';
  end if;
  if not ready then
    raise exception 'complete identity verification before posting' using errcode='42501',
      detail='posting_verification_required';
  end if;
end;
$function$;
alter function internal.assert_posting_verification_ready(uuid,boolean) owner to postgres;
revoke all on function internal.assert_posting_verification_ready(uuid,boolean) from public, anon, authenticated, service_role;

CREATE OR REPLACE FUNCTION internal.get_owner_verification_readiness()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.price_draft_actor(); result jsonb;
begin
  with facts as materialized (
    select internal.posting_permission_key(actor,null) is not null as verified,
      exists(select 1 from private.verification_phone_proofs p
        where p.owner_id=actor and p.revoked_at is null) as phone,
      exists(select 1 from private.verification_localities l
        where l.owner_id=actor) as locality
  )
  select jsonb_build_object(
    'verification_ready',f.verified and f.phone and f.locality,
    'phone_verified',f.phone,'locality_confirmed',f.locality
  ) into result from facts f;
  -- Canonical readiness is VOLATILE; the conservative conjunction guarantees
  -- the DTO implication even across concurrent proof transitions. It is a
  -- current observation, never permission for a later submit command.
  perform internal.price_draft_actor();
  return result;
end;
$function$;
alter function internal.get_owner_verification_readiness() owner to postgres;
revoke all on function internal.get_owner_verification_readiness() from public, anon, authenticated, service_role;
grant execute on function internal.get_owner_verification_readiness() to authenticated;

CREATE OR REPLACE FUNCTION internal.release_frontend_content_hold(p_hold uuid, p_expected_version integer, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
declare actor uuid:=internal.staff_actor('content:restore');target uuid;subject uuid;h private.frontend_content_holds;
  post private.posts;state private.frontend_post_hold_state;review_reason text;did_restore boolean:=false;
  funded timestamptz;
begin
  review_reason:=internal.retention_reason(p_reason);
  select x.post_id,x.account_id into target,subject from private.frontend_content_holds x where x.id=p_hold;
  if not found then raise exception 'content hold unavailable' using errcode='PT409';end if;
  perform internal.lock_verification_subject(subject);
  select * into post from private.posts where id=target for update;
  select * into h from private.frontend_content_holds where id=p_hold for update;

  actor:=internal.staff_actor('content:restore');
  if actor=subject or actor=h.actor_id or actor=h.reporter_id then raise exception 'independent restoration reviewer required' using errcode='42501';end if;
  if h.released_at is not null then
    if h.released_by=actor and h.release_reason=review_reason and h.version=p_expected_version+1 then return jsonb_build_object('hold_id',h.id,'status','released','restored',h.restored,'reused',true);end if;
    raise exception 'content hold release changed' using errcode='PT409';
  end if;
  if h.version is distinct from p_expected_version or h.version>=2147483647 then raise exception 'represented content hold changed' using errcode='PT409';end if;
  update private.frontend_content_holds set version=version+1,released_at=clock_timestamp(),released_by=actor,release_reason=review_reason where id=h.id;
  if not exists(select 1 from private.frontend_content_holds x where x.post_id=target and x.released_at is null) then
    -- A paid post whose slot ran on in a renewal while it was held
    -- (20261114093742): its end date first catches up with the slot's run,
    -- so it is restored (or kept) with the days it has, not expired at once.
    if post.kind<>'event' then
      select max(f.funded_until) into funded from internal.post_funding(target) f;
      if funded>clock_timestamp() and post.visible_until is distinct from funded then
        update private.posts set visible_until=funded where id=target returning * into post;
        update private.post_search_documents set visible_until=funded where post_id=target;
      end if;
    end if;
    select * into state from private.frontend_post_hold_state where post_id=target for update;
    if post.status='paused' and post.status_reason='staff_hidden' and post.revision<2147483647 then
      if not state.content_changed and post.revision=state.hidden_revision and state.prior_status='live'
        and internal.posting_permission_key(subject,target) is not null and exists(select 1 from private.frontend_restorable_posts x where x.id=target) then
        update private.posts set status='live',status_reason=state.prior_reason,revision=revision+1 where id=target;
        perform internal.write_post_projection(target);did_restore:=true;
      else
        update private.posts set status_reason=case when state.prior_status='paused' then state.prior_reason else 'staff_review_cleared' end,revision=revision+1 where id=target;
      end if;
    end if;
    delete from private.frontend_post_hold_state where post_id=target;
  end if;
  update private.frontend_content_holds set restored=did_restore where id=h.id;
  perform internal.staff_actor('content:restore');
  return jsonb_build_object('hold_id',h.id,'status','released','restored',did_restore);
end$function$;
alter function internal.release_frontend_content_hold(uuid,integer,text) owner to postgres;
revoke all on function internal.release_frontend_content_hold(uuid,integer,text) from public, anon, authenticated, service_role;

commit;
