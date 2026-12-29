-- Completeness manifest for the nightly database backup
-- (.github/workflows/database-backup.yml). Run with psql from the backup
-- directory, right after the dump, with -v schemas=<comma-separated list>.
--
-- Read-only: one repeatable-read, read-only transaction, so the row counts and
-- the schema fingerprint describe the same moment. It returns only numbers and
-- catalogue hashes, never row contents. Both files go inside the encrypted
-- archive; a restore drill compares them with the restored database.
\set ON_ERROR_STOP on
\set QUIET on
\pset format unaligned
\pset fieldsep '\t'
\pset tuples_only on
\pset footer off

begin transaction isolation level repeatable read read only;
-- Error out instead of silently counting only the rows a policy shows.
set local row_security = off;
-- Bounded so a slow or blocked count can never hold up the backup upload: a
-- DDL lock (a migration being applied) fails fast instead of queueing.
set local statement_timeout = '3min';
set local lock_timeout = '10s';

-- Exact row count of every ordinary table (and leaf partition) in the schemas
-- whose data the backup dumps: schema, table, rows. A table the backup role
-- cannot read (pg_dump skips its data too) is listed as no_access instead of
-- failing the whole manifest.
\o row-counts-live.tsv
select n.nspname, c.relname,
  case when has_table_privilege(c.oid, 'select') then
    (xpath('/row/c/text()',
      query_to_xml(format('select count(*) as c from %I.%I', n.nspname, c.relname), false, true, '')
    ))[1]::text
  else 'no_access' end
from pg_class c
join pg_namespace n on n.oid = c.relnamespace
where c.relkind = 'r' and n.nspname = any (string_to_array(:'schemas', ','))
order by n.nspname collate "C", c.relname collate "C";

-- The foundation schema fingerprint, run exactly as fingerprint.json
-- productionCheck.howToCompare describes: category, items, md5.
set local search_path to "$user", public;
\o fingerprint.tsv
\ir ../../database/foundation/fingerprint.sql

-- Every table rule (check, key, reference) in words: the lines behind the
-- fingerprint's `constraints` row, so restore.sh can name one that differs.
\o constraints.tsv
select s from (
  select r.relname || ':' || c.conname || ':' || pg_get_constraintdef(c.oid) as s
  from pg_constraint c join pg_class r on r.oid = c.conrelid join pg_namespace n on n.oid = r.relnamespace
  where n.nspname in ('api', 'internal', 'private') and c.contype in ('c', 'f', 'p', 'u', 'x')
) rules
order by s collate "C";

-- What a dump leaves out, as ready SQL for restore.sh: extensions (needed
-- before the structure) ...
\o restore-before.sql
select format('create extension if not exists %I with schema %I;', e.extname, n.nspname)
from pg_extension e join pg_namespace n on n.oid = e.extnamespace
where n.nspname = 'extensions'
order by e.extname collate "C";
-- ... and, after it, the application's triggers on Supabase's own tables (the
-- sign-up ones on auth.users), its event triggers, its rules on the realtime
-- tables, the default rights of new objects, and the migration history's tables.
\o restore-after.sql
select pg_get_triggerdef(t.oid) || ';'
from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace cn on cn.oid = c.relnamespace
join pg_proc p on p.oid = t.tgfoid join pg_namespace n on n.oid = p.pronamespace
where not t.tgisinternal and n.nspname in ('api', 'internal', 'private', 'public')
  and cn.nspname not in ('api', 'internal', 'private', 'public')
order by cn.nspname collate "C", c.relname collate "C", t.tgname collate "C";
-- A new project opens every new table and function in public to visitors, and
-- every new function to everyone; close that first, then grant what was granted.
select format('alter default privileges for role postgres%s revoke all on %s from public, anon, authenticated, service_role;', place, kind)
from (values (' in schema public', 'tables'), (' in schema public', 'sequences'),
  (' in schema public', 'functions'), ('', 'functions')) as closed(place, kind);
select format('alter default privileges for role postgres%s grant %s on %s to %s;',
  coalesce(' in schema ' || quote_ident(n.nspname), ''), string_agg(a.privilege_type, ', ' order by a.privilege_type),
  case d.defaclobjtype when 'r' then 'tables' when 'S' then 'sequences' when 'f' then 'functions' else 'types' end,
  coalesce(quote_ident(r.rolname), 'public'))
from pg_default_acl d cross join lateral aclexplode(d.defaclacl) a
left join pg_namespace n on n.oid = d.defaclnamespace left join pg_roles r on r.oid = a.grantee
where d.defaclrole = 'postgres'::regrole and a.grantee <> d.defaclrole
  and (n.nspname is null or n.nspname in ('api', 'internal', 'private', 'public'))
group by n.nspname, d.defaclobjtype, r.rolname order by 1;
select format('create event trigger %I on %s%s execute function %I.%I();', t.evtname, t.evtevent,
  case when t.evttags is not null
    then ' when tag in (' || (select string_agg(quote_literal(tag), ', ') from unnest(t.evttags) tag) || ')'
    else '' end, n.nspname, p.proname)
from pg_event_trigger t join pg_proc p on p.oid = t.evtfoid join pg_namespace n on n.oid = p.pronamespace
where n.nspname in ('api', 'internal', 'private', 'public')
order by t.evtname collate "C";
select format('create policy %I on %I.%I as %s for %s to %s%s%s;', policyname, schemaname, tablename,
  permissive, cmd, (select string_agg(quote_ident(r), ', ') from unnest(roles) r),
  ' using (' || qual || ')', ' with check (' || with_check || ')')
from pg_policies where schemaname = 'realtime'
order by tablename collate "C", policyname collate "C";
select 'create schema if not exists supabase_migrations;'
where to_regnamespace('supabase_migrations') is not null;
select format('create table if not exists %I.%I (%s);', n.nspname, c.relname,
  string_agg(format('%I %s', a.attname, format_type(a.atttypid, a.atttypmod)), ', ' order by a.attnum))
from pg_class c join pg_namespace n on n.oid = c.relnamespace
join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
where n.nspname = 'supabase_migrations' and c.relkind = 'r'
group by n.nspname, c.relname order by c.relname collate "C";
\o
commit;
