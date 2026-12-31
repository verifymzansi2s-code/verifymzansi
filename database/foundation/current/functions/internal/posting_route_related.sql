-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.posting_route_related(p_one uuid, p_other uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog'
AS $function$
  -- One person, or two accounts with a phone number (checked now or before) or
  -- a sign-in email in common. A tag after "+" and the dots of a Gmail address
  -- make no other mailbox.
  with contacts as (
    select p.owner_id as id,'phone' as kind,p.phone as value from private.verification_phone_proofs p where p.owner_id in (p_one,p_other)
    union select r.owner_id,'phone',r.phone from private.posting_route_permissions r where r.owner_id in (p_one,p_other)
    union select m.id,'email',case when m.host in ('gmail.com','googlemail.com') then replace(m.name,'.','')||'@gmail.com' else m.name||'@'||m.host end
      from (select a.id,split_part(split_part(lower(a.mail),'@',1),'+',1) as name,split_part(lower(a.mail),'@',2) as host
        from (select u.id,u.email::text as mail from auth.users u where u.id in (p_one,p_other)
          union select r.owner_id,r.sign_in_email from private.posting_route_permissions r where r.owner_id in (p_one,p_other)) a
        where a.mail is not null) m
  )
  select internal.same_identity(p_one,p_other)
    or exists(select 1 from contacts a join contacts b on b.kind=a.kind and b.value=a.value where a.id=p_one and b.id=p_other);
$function$;
alter function internal.posting_route_related(uuid,uuid) owner to postgres;
revoke all on function internal.posting_route_related(uuid,uuid) from public;
