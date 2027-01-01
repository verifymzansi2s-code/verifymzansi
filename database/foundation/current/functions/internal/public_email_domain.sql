-- Generated from the replay of database/foundation by `pnpm db:foundation:snapshot`.
-- Do not edit; change the schema with a reviewed file in database/foundation/updates/.

CREATE OR REPLACE FUNCTION internal.public_email_domain(p_domain text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog'
AS $function$
  -- Well-known mail providers open to everyone: their domain says nothing about
  -- a company. Never complete, so a domain is a flag for staff, never a block.
  select coalesce(lower(p_domain) ~ ('(^|[.])(gmail[.]com|googlemail[.]com|yahoo[.]com|yahoo[.]co[.](za|uk|in)|ymail[.]com|rocketmail[.]com'
    '|outlook[.]com|hotmail[.](com|co[.](za|uk))|live[.](com|co[.]za)|msn[.]com|icloud[.]com|me[.]com|mac[.]com|aol[.]com'
    '|proton[.]me|protonmail[.]com|pm[.]me|gmx[.](com|net|de)|mail[.]com|zoho[.]com|zohomail[.]com|yandex[.](com|ru)|mail[.]ru'
    '|tutanota[.]com|tuta[.](com|io)|fastmail[.]com|hushmail[.]com|webmail[.]co[.]za|vodamail[.]co[.]za|mtnloaded[.]co[.]za'
    '|mweb[.]co[.]za|telkomsa[.]net|iafrica[.]com|absamail[.]co[.]za|lantic[.]net|icon[.]co[.]za)$'),false);
$function$;
alter function internal.public_email_domain(text) owner to postgres;
revoke all on function internal.public_email_domain(text) from public;
