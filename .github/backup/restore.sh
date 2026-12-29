#!/usr/bin/env bash
# Restores one unpacked database backup into an EMPTY Supabase project and
# proves the result. Every archive carries its own copy, so a restore needs only
# the archive, the private key, bash and psql 17 (docs/RUNBOOK.md, "Restoring").
#
#   bash restore.sh <unpacked folder> --check     only checks the files
#   PGPASSWORD=... bash restore.sh <unpacked folder> "host=... user=... dbname=postgres"
#
# It stops before changing anything when a file is missing or altered, when the
# backup says part of it failed (--accept-problems continues all the same), or
# when the target already holds this application. The password comes from the
# environment, never the command line.
set -euo pipefail

say() { printf '%s\n' "$*" >&2; }
stop() {
  say "STOPPED: $*"
  exit 1
}

REQUIRED=(roles.sql schema.sql app-schema.sql data.sql platform-schema.sql platform-data.sql
  restore-before.sql restore-after.sql fingerprint.sql ROW-COUNTS.tsv FINGERPRINT.tsv restore.sh)

folder=${1:-}
target=${2:-}
[ -d "$folder" ] || stop "say which folder holds the unpacked backup"
[ -n "$target" ] || stop "say --check, or give the target connection"
accept=${3:-}
cd "$folder"

# 1. Every required file is listed, present and unchanged. `sha256sum
# --ignore-missing` would pass over a missing file, so each is looked up first.
[ -s MANIFEST.txt ] || stop "MANIFEST.txt is missing"
grep -E '^[0-9a-f]{64} [ *]' MANIFEST.txt > .sums || stop "MANIFEST.txt lists no files"
missing=()
for file in "${REQUIRED[@]}"; do
  grep -Eq "^[0-9a-f]{64} [ *]${file//./\\.}\$" .sums || missing+=("$file (not in MANIFEST.txt)")
done
while read -r _ file; do
  [ -s "${file#\*}" ] || missing+=("${file#\*} (listed, but missing or empty)")
done < .sums
[ "${#missing[@]}" = 0 ] || stop "the backup is not complete: $(printf '%s; ' "${missing[@]}")"
sha256sum -c .sums > /dev/null || stop "a file does not match MANIFEST.txt"
rm -f .sums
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
[ "$(ask "select to_regnamespace('private') is null and not exists (select 1 from auth.users)")" = t ] \
  || stop "the target is not empty"

# 3. Extensions first (the search indexes need pg_trgm), then the application's
# structure and every row in one transaction, then what those leave out
# (restore-after.sql). A project already has its own, protected Auth and
# extension objects, so app-schema.sql is used and not schema.sql, which holds
# them too and is kept for comparison.
say "Restoring..."
export PGOPTIONS='-c client_min_messages=warning'
run --file restore-before.sql > /dev/null
run --single-transaction --file app-schema.sql \
  --command 'set session_replication_role = replica' --file data.sql > /dev/null
run --single-transaction --file restore-after.sql \
  --command 'set session_replication_role = replica' --file platform-data.sql > /dev/null

# The time limits of the API roles, which Supabase sets itself; one it refuses is named.
grep '^ALTER ROLE ' roles.sql > .roles || true
while read -r setting; do
  ask "$setting" > /dev/null 2>&1 || say "Note: not accepted here, check it by hand: $setting"
done < .roles
rm -f .roles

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
  printf '%s|%s|%s\n' "$schema" "$table" "$dumped" >> .expected
done < ROW-COUNTS.tsv > .count.sql
run --tuples-only --no-align --file .count.sql > .restored
if ! diff .expected .restored > .difference; then
  problem "row counts differ (< backup, > restored):"
  cat .difference >&2
fi
rm -f .expected .restored .difference .count.sql

run --tuples-only --no-align --field-separator $'\t' \
  --command 'set search_path to "$user", public' --file fingerprint.sql > .fingerprint
# Postgres prints one rule (payment_refund_requests_send_state) with fewer
# brackets after a restore, so `constraints` may keep its count with another hash.
while IFS=$'\t' read -r category items hash; do
  read -r now_items now_hash < <(awk -F '\t' -v c="$category" '$1 == c { print $2, $3 }' .fingerprint)
  if [ "$items" != "$now_items" ]; then
    problem "structure: $category has ${now_items:-none}, the backup $items"
  elif [ "$hash" != "$now_hash" ]; then
    if [ "$category" = constraints ]; then say "Note: constraints: same $items, printed differently."
    else problem "structure: $category differs"; fi
  fi
done < FINGERPRINT.tsv
rm -f .fingerprint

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

[ "$failed" = 0 ] || stop "the restore is not proven; do not use this database"
say "Restored and proven: $tables tables, $rows rows."
