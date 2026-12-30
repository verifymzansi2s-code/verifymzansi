#!/usr/bin/env bash
# Restores one unpacked database backup into an EMPTY Supabase project and
# proves the result. Every archive carries its own copy, so a restore needs only
# the archive, the private key, bash and psql 17 (docs/RUNBOOK.md, "Restoring").
#
#   bash restore.sh <unpacked folder> --check     only checks the files
#   PGPASSWORD=... bash restore.sh <unpacked folder> "host=... user=... dbname=postgres"
#
# It stops before changing anything when a file is missing, altered or not on the
# archive's own list, when the backup says part of it failed (--accept-problems
# continues all the same), or when the target already holds anything of an
# application. The password comes from the
# environment, never the command line.
set -euo pipefail

say() { printf '%s\n' "$*" >&2; }
stop() {
  say "STOPPED: $*"
  exit 1
}

REQUIRED=(roles.sql schema.sql app-schema.sql data.sql platform-schema.sql platform-data.sql
  restore-before.sql restore-after.sql fingerprint.sql ROW-COUNTS.tsv FINGERPRINT.tsv
  CONSTRAINTS.tsv restore.sh)

folder=${1:-}
target=${2:-}
[ -d "$folder" ] || stop "say which folder holds the unpacked backup"
[ -n "$target" ] || stop "say --check, or give the target connection"
accept=${3:-}
cd "$folder"
# Work files stay out of the folder: what a stopped run left there must never be
# counted again by the next one.
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# 1. Every required file is listed, present and unchanged, and nothing else is in
# the folder. `sha256sum --ignore-missing` would pass over a missing file, so each
# is looked up first.
[ -s MANIFEST.txt ] || stop "MANIFEST.txt is missing"
grep -E '^[0-9a-f]{64} [ *]' MANIFEST.txt > "$work/sums" || stop "MANIFEST.txt lists no files"
missing=()
for file in "${REQUIRED[@]}"; do
  grep -Eq "^[0-9a-f]{64} [ *]${file//./\\.}\$" "$work/sums" || missing+=("$file (not in MANIFEST.txt)")
done
while read -r _ file; do
  [ -s "${file#\*}" ] || missing+=("${file#\*} (listed, but missing or empty)")
done < "$work/sums"
[ "${#missing[@]}" = 0 ] || stop "the backup is not complete: $(printf '%s; ' "${missing[@]}")"
sha256sum -c "$work/sums" > /dev/null || stop "a file does not match MANIFEST.txt"
extra=$({ echo MANIFEST.txt; sed -E 's/^[0-9a-f]{64} [ *]//' "$work/sums"; } \
  | grep -Fxv -f - <(find . -mindepth 1 -maxdepth 1 | sed 's|^\./||') || true)
[ -z "$extra" ] || stop "not on the list in MANIFEST.txt: $(tr '\n' ' ' <<< "$extra")"
# The list of table rules is the one the structure fingerprint was made from.
hash_of() { printf '%s' "$(cat "$1")" | md5sum | cut -d ' ' -f 1; }
[ "$(hash_of CONSTRAINTS.tsv)" = "$(awk -F '\t' '$1 == "constraints" { print $3 }' FINGERPRINT.tsv)" ] \
  || stop "CONSTRAINTS.tsv does not belong to FINGERPRINT.tsv"
if grep '^problem: ' MANIFEST.txt >&2 && [ "$accept" != --accept-problems ]; then
  stop "the backup job recorded the problems above; add --accept-problems to restore what there is"
fi
say "Files: all ${#REQUIRED[@]} present and unchanged."
[ "$target" != --check ] || exit 0

run() { psql --no-psqlrc --quiet --set ON_ERROR_STOP=1 --dbname "$target" "$@"; }
ask() { run --tuples-only --no-align --command "$1"; }

# 2. Only an empty project: never on top of data.
[ "$(ask "select to_regclass('auth.users') is not null and to_regclass('realtime.messages') is not null")" = t ] \
  || stop "the target has no Auth or Realtime tables; use a new Supabase project that finished starting"
found=$(
  run --tuples-only --no-align << 'SQL'
with ours as (select oid, nspname from pg_namespace where nspname in ('api', 'internal', 'private', 'public')),
own(class, id, name) as (
  select 'pg_namespace'::regclass, oid, 'schema ' || nspname from ours where nspname <> 'public'
  union all select 'pg_class'::regclass, c.oid, 'table or view ' || n.nspname || '.' || c.relname
    from pg_class c join ours n on n.oid = c.relnamespace where c.relkind in ('r', 'p', 'v', 'm', 'f', 'S')
  union all select 'pg_proc'::regclass, p.oid, 'function ' || n.nspname || '.' || p.proname
    from pg_proc p join ours n on n.oid = p.pronamespace
  union all select 'pg_type'::regclass, t.oid, 'type ' || n.nspname || '.' || t.typname
    from pg_type t join ours n on n.oid = t.typnamespace where t.typtype in ('d', 'e', 'r')
)
select name from own
where not exists (select 1 from pg_depend d where d.classid = class and d.objid = id and d.deptype = 'e')
union all select 'rule ' || policyname || ' on ' || schemaname || '.' || tablename
  from pg_policies where schemaname in ('auth', 'realtime', 'storage')
union all select 'an account in auth.users' where exists (select 1 from auth.users)
order by 1 limit 5;
SQL
)
[ -z "$found" ] || stop "the target is not empty: $(tr '\n' ';' <<< "$found")"
[ "$(ask "select to_regclass('supabase_migrations.schema_migrations') is null")" = t ] \
  || [ "$(ask "select not exists (select 1 from supabase_migrations.schema_migrations)")" = t ] \
  || stop "the target is not empty: it has a migration history"

# 3. Extensions first (the search indexes need pg_trgm), then the application's
# structure and every row in one transaction, then what those leave out
# (restore-after.sql). A project already has its own, protected Auth and
# extension objects, so app-schema.sql is used and not schema.sql, which holds
# them too and is kept for comparison.
say "Restoring..."
export PGOPTIONS='-c client_min_messages=warning'
run --file restore-before.sql > /dev/null
# The hosted owner role may set a pg_trgm limit on a function only in a session
# that has loaded the extension.
run --single-transaction --command "select extensions.word_similarity('a', 'a')" --file app-schema.sql \
  --command 'set session_replication_role = replica' --file data.sql > /dev/null
run --single-transaction --file restore-after.sql \
  --command 'set session_replication_role = replica' --file platform-data.sql > /dev/null

# The time limits of the API roles, which Supabase sets itself; one it refuses is named.
grep '^ALTER ROLE ' roles.sql > "$work/roles" || true
while read -r setting; do
  ask "$setting" > /dev/null 2>&1 || say "Note: not accepted here, check it by hand: $setting"
done < "$work/roles"

# 4. Proof: the same rows, the same structure, the rules in force.
say "Checking..."
failed=0
problem() {
  say "PROBLEM: $*"
  failed=1
}
tables=0
rows=0
while IFS=$'\t' read -r schema table _ dumped; do
  [ "$schema" != schema ] || continue
  [ "$dumped" != not_in_dump ] || continue
  tables=$((tables + 1))
  rows=$((rows + dumped))
  printf 'select %s, %s, count(*) from %s;\n' "'$schema'" "'$table'" "\"$schema\".\"$table\""
  printf '%s|%s|%s\n' "$schema" "$table" "$dumped" >> "$work/expected"
done < ROW-COUNTS.tsv > "$work/count.sql"
run --tuples-only --no-align --file "$work/count.sql" > "$work/restored"
if ! diff "$work/expected" "$work/restored" > "$work/difference"; then
  problem "row counts differ (first the backup, then the restored database):"
  cat "$work/difference" >&2
fi

run --tuples-only --no-align --field-separator $'\t' \
  --command 'set search_path to "$user", public' --file fingerprint.sql > "$work/fingerprint"
while IFS=$'\t' read -r category items hash; do
  read -r now_items now_hash < <(awk -F '\t' -v c="$category" '$1 == c { print $2, $3 }' "$work/fingerprint") || true
  if [ "$items" != "${now_items:-none}" ]; then
    problem "structure: $category has ${now_items:-none}, the backup $items"
  elif [ "$hash" != "$now_hash" ] && [ "$category" != constraints ]; then
    problem "structure: $category differs"
  fi
done < FINGERPRINT.tsv
[ "$(cut -f 1 FINGERPRINT.tsv)" = "$(cut -f 1 "$work/fingerprint")" ] \
  || problem "structure: the restored database has other kinds of objects than the backup"

# The table rules (checks, keys, references) one by one. Postgres prints exactly
# one of them with fewer brackets after a restore, which changes nothing in what
# it allows: only that rule, from exactly the first text to exactly the second,
# may differ.
run --tuples-only --no-align > "$work/constraints" << 'SQL'
set search_path to "$user", public;
select s from (
  select r.relname || ':' || c.conname || ':' || pg_get_constraintdef(c.oid) as s
  from pg_constraint c join pg_class r on r.oid = c.conrelid join pg_namespace n on n.oid = r.relnamespace
  where n.nspname in ('api', 'internal', 'private') and c.contype in ('c', 'f', 'p', 'u', 'x')
) rules
order by s collate "C";
SQL
[ "$(hash_of "$work/constraints")" = "$(awk -F '\t' '$1 == "constraints" { print $3 }' "$work/fingerprint")" ] \
  || problem "structure: the table rules could not be listed completely"
# `diff` prints differently on other systems, so the lists are compared with comm.
printed_before=$(
  cat << 'RULE'
payment_refund_requests:payment_refund_requests_send_state:CHECK ((((send_attempts >= 0) AND (send_attempts <= 3)) AND ((send_attempts = 0) = (last_send_at IS NULL)) AND ((send_attempts = 0) = (send_outcome IS NULL)) AND ((send_outcome IS NULL) OR (send_outcome = ANY (ARRAY['unknown'::text, 'accepted'::text, 'refused'::text])))))
RULE
)
printed_after=$(
  cat << 'RULE'
payment_refund_requests:payment_refund_requests_send_state:CHECK (((send_attempts >= 0) AND (send_attempts <= 3) AND ((send_attempts = 0) = (last_send_at IS NULL)) AND ((send_attempts = 0) = (send_outcome IS NULL)) AND ((send_outcome IS NULL) OR (send_outcome = ANY (ARRAY['unknown'::text, 'accepted'::text, 'refused'::text])))))
RULE
)
LC_ALL=C sort CONSTRAINTS.tsv > "$work/rules-backup"
LC_ALL=C sort "$work/constraints" > "$work/rules-restored"
gone=$(LC_ALL=C comm -23 "$work/rules-backup" "$work/rules-restored")
new=$(LC_ALL=C comm -13 "$work/rules-backup" "$work/rules-restored")
if [ "$gone" = "$printed_before" ] && [ "$new" = "$printed_after" ]; then
  say "Note: payment_refund_requests_send_state is printed with fewer brackets, as expected."
elif [ -n "$gone$new" ]; then
  problem "table rules differ. In the backup:"
  grep -Fxv -- "$printed_before" <<< "$gone" >&2 || true
  say "and in the restored database:"
  grep -Fxv -- "$printed_after" <<< "$new" >&2 || true
fi

rule() { [ "$(ask "$2")" = t ] || problem "$1"; }
while read -r trigger; do
  name=$(sed -E 's/^CREATE TRIGGER "?([a-z_]+)"? .*/\1/' <<< "$trigger")
  rule "the trigger $name on Supabase's own table is missing" \
    "select exists (select 1 from pg_trigger where tgname = '$name' and tgenabled <> 'D')"
done < <(grep '^CREATE TRIGGER ' restore-after.sql)
rule "the search extension pg_trgm is missing" \
  "select exists (select 1 from pg_extension where extname = 'pg_trgm')"
rule "the owner inbox rule is not on realtime.messages" \
  "select exists (select 1 from pg_policies where schemaname = 'realtime' and tablename = 'messages' and policyname = 'owner_inbox_receive' and qual like '%can_receive_owner_topic%')"
rule "realtime.messages does not enforce its rules" \
  "select relrowsecurity from pg_class where oid = 'realtime.messages'::regclass"
rule "an application table is readable without going through api" \
  "select not exists (select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace, unnest(array['anon', 'authenticated']) r where n.nspname in ('private', 'internal', 'public') and c.relkind in ('r', 'p', 'v', 'm') and has_schema_privilege(r, n.oid, 'usage') and has_table_privilege(r, c.oid, 'select, insert, update, delete'))"
rule "a new table is not given row level security" \
  "begin; create table private.restore_check (id int); select relrowsecurity from pg_class where oid = 'private.restore_check'::regclass; rollback"

rule "a new function or table is open to visitors" \
  "begin; create function api.restore_check() returns int language sql as 'select 1'; create table public.restore_check (id int); select not has_function_privilege('anon', 'api.restore_check()', 'execute') and not has_table_privilege('anon', 'public.restore_check', 'select'); rollback"

[ "$tables" != 0 ] || problem "the backup lists no tables"
[ "$failed" = 0 ] || stop "the restore is not proven; do not use this database"
say "Restored and proven: $tables tables, $rows rows."
