/**
 * The database backup of .github/workflows/database-backup.yml, run from a
 * computer, for when GitHub Actions cannot run it. Same schemas, same Supabase
 * CLI dump commands, same completeness counts, same encryption key and the same
 * restore script inside the archive; it only reads the database. Needs Docker Desktop and Git (for gpg).
 *
 *   node scripts/backup-database-from-computer.mjs <folder>
 *
 * It asks for the database password (never shown, stored or put on a command
 * line). The rows exist unencrypted only in the memory of a container that is
 * removed at the end; the folder receives one encrypted file. Keep a copy of
 * that file somewhere other than this computer. RUNBOOK: Database Backups.
 */
import { spawn, spawnSync } from "node:child_process";
import { createWriteStream, mkdirSync, readFileSync, renameSync, statSync } from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const IMAGE = "ghcr.io/supabase/postgres:17.11.0.004";
/** The application's own schemas; Supabase makes the others in every project. */
const APP_SCHEMAS = "api,private,internal,public";
const DUMMY = "taken-from-the-environment";

const { values: options, positionals } = parseArgs({
  allowPositionals: true,
  options: {
    // For a restore drill against a local container; production needs none.
    host: { type: "string" },
    user: { type: "string" },
    database: { type: "string", default: "postgres" },
    network: { type: "string" },
    "public-key": {
      type: "string",
      default: path.join(root, ".github/backup/database-backup-public-key.asc"),
    },
  },
});
const folder = positionals[0];
if (!folder)
  stop("Say where to put the backup: node scripts/backup-database-from-computer.mjs <folder>");

function stop(message) {
  console.error(message);
  process.exit(1);
}

/** The workflow is the one place that names the project and the schemas. */
const workflow = readFileSync(path.join(root, ".github/workflows/database-backup.yml"), "utf8");
function setting(name) {
  const line = workflow.split("\n").find((text) => text.trim().startsWith(`${name}: `));
  const value = line
    ?.trim()
    .slice(name.length + 2)
    .split(/\s/)[0];
  if (!value) stop(`${name} is not in database-backup.yml`);
  return value;
}
const project = setting("SUPABASE_PROJECT_REF");
const schemas = setting("BACKUP_SCHEMAS");
const platformSchemas = setting("PLATFORM_SCHEMAS");
const host = options.host ?? setting("SUPABASE_POOLER_HOST");
const user = options.user ?? `postgres.${project}`;

/** The CLI's own dump script for these flags, with the login left to the environment. */
function dumpCommands(...flags) {
  const url = `postgresql://postgres:${DUMMY}@127.0.0.1:5432/postgres`;
  const cli = path.join(root, "node_modules/supabase/dist/supabase.js");
  const run = spawnSync(process.execPath, [
    cli,
    "db",
    "dump",
    "--db-url",
    url,
    "--dry-run",
    ...flags,
  ]);
  const script = run.stdout?.toString("utf8") ?? "";
  if (run.status !== 0 || !/^pg_dump/m.test(script))
    stop(`The Supabase CLI gave no dump commands.\n${run.stderr ?? run.error}`);
  return (
    script
      .replaceAll("\r\n", "\n")
      .replace(/^export PG\w+=.*$/gm, "")
      // The dry run prints this list unquoted; the shell would read its | as pipes.
      .replace(/--schema=(\S+)/g, "--schema='$1'")
  );
}

const inContainer = `
set -euo pipefail
cd /work
say() { echo "$*" >&2; }
say "Checking the login..."
psql --no-psqlrc --quiet --command 'select 1' > /dev/null
started=$(date -u +%Y-%m-%dT%H:%M:%SZ)
say "Reading the roles, the structure and the data..."
bash /in/roles.sh > roles.sql
bash /in/schema.sh > schema.sql
bash /in/app-schema.sh > app-schema.sql
bash /in/data.sh > data.sql
bash /in/platform-schema.sh > platform-schema.sql
bash /in/platform-data.sh > platform-data.sql
finished=$(date -u +%Y-%m-%dT%H:%M:%SZ)
for table in 'auth"?\\."?users' 'private"?\\."?profiles' 'private"?\\."?posts' 'private"?\\."?payments' 'private"?\\."?evidence_cases'; do
  grep -Eq "^COPY \\"?$table\\"? " data.sql || { say "The data has no section for $table"; exit 1; }
done
grep -Eq 'CREATE (OR REPLACE )?FUNCTION "?api"?\\."?get_my_billing"?\\(' schema.sql || { say "The structure is incomplete"; exit 1; }
grep -Eq '^CREATE POLICY "owner_inbox_receive" ON "realtime"\\."messages" ' platform-schema.sql || { say "The owner inbox rule is missing"; exit 1; }
grep -Eq '^COPY "supabase_migrations"\\."schema_migrations" ' platform-data.sql || { say "The migration history is missing"; exit 1; }
say "Counting every table..."
psql --no-psqlrc --quiet -v schemas="$SCHEMAS,supabase_migrations" -f /repo/.github/backup/backup-manifest.sql
awk -f /in/dump-row-counts.awk data.sql platform-data.sql > dumped.tsv
awk -v app_schemas=api,private,internal,public -v gaps_file=gaps.txt \\
  -f /in/merge-row-counts.awk dumped.tsv row-counts-live.tsv > ROW-COUNTS.tsv
mv fingerprint.tsv FINGERPRINT.tsv
mv constraints.tsv CONSTRAINTS.tsv
grep -q 'create extension if not exists pg_trgm ' restore-before.sql && grep -q '^create event trigger require_table_rls ' restore-after.sql \\
  && grep -q '^create policy owner_inbox_receive ' restore-after.sql \\
  && grep -q '^CREATE TRIGGER create_account_profile ' restore-after.sql || { say "The restore steps are incomplete"; exit 1; }
cp /repo/.github/backup/restore.sh /repo/database/foundation/fingerprint.sql .
sed -i 's/\\r$//' restore.sh fingerprint.sql
gaps=$(cat gaps.txt)
rm gaps.txt dumped.tsv row-counts-live.tsv
files="roles.sql schema.sql app-schema.sql data.sql platform-schema.sql platform-data.sql restore-before.sql restore-after.sql fingerprint.sql restore.sh ROW-COUNTS.tsv FINGERPRINT.tsv CONSTRAINTS.tsv"
[ "$gaps" = 0 ] || { say "$gaps table(s) are missing rows"; exit 1; }
{
  echo "project: $PROJECT"
  echo "backend: foundation"
  echo "made_by: scripts/backup-database-from-computer.mjs"
  echo "schemas: $SCHEMAS"
  echo "platform_schemas: $PLATFORM (complete)"
  echo "dump_started_utc: $started"
  echo "dump_finished_utc: $finished"
  sha256sum $files
} > MANIFEST.txt
bash restore.sh . --check
awk -F '\\t' 'NR > 1 && $4 != "not_in_dump" { n++; r += $4 } END { printf "%d tables, %d rows\\n", n, r }' ROW-COUNTS.tsv >&2
tar -czf - MANIFEST.txt $files
`;

function askPassword() {
  if (process.env.PGPASSWORD) return Promise.resolve(process.env.PGPASSWORD);
  if (!process.stdin.isTTY) stop("Run this in a terminal: it asks for the database password.");
  process.stderr.write("Database password (nothing shows while you type or paste): ");
  return new Promise((resolve) => {
    let typed = "";
    process.stdin.setRawMode(true).setEncoding("utf8").resume();
    process.stdin.on("data", (text) => {
      for (const key of text) {
        if (key === "\u0003") process.exit(130);
        if (key === "\r" || key === "\n") {
          process.stdin.setRawMode(false).pause();
          process.stderr.write("\n");
          return resolve(typed.trim());
        }
        typed = key === "\u007f" || key === "\b" ? typed.slice(0, -1) : typed + key;
      }
    });
  });
}

const gpg = ["gpg", "C:/Program Files/Git/usr/bin/gpg.exe"].find(
  (program) => spawnSync(program, ["--version"]).status === 0
);
if (!gpg) stop("gpg is missing: install Git for Windows.");
const sealing = [
  ...["--batch", "--quiet", "--no-options", "--trust-model", "always"],
  ...["--recipient-file", options["public-key"].replaceAll("\\", "/"), "--encrypt"],
];
// Tried before anything is read, so a problem with the key shows at once.
const trial = spawnSync(gpg, sealing, { input: "test" });
if (trial.status !== 0) stop(`gpg could not encrypt with the backup key.\n${trial.stderr}`);
if (spawnSync("docker", ["info"]).status !== 0) stop("Start Docker Desktop first.");

const files = {
  "roles.sh": dumpCommands("--role-only"),
  "schema.sh": dumpCommands("--schema", schemas),
  "app-schema.sh": dumpCommands("--schema", APP_SCHEMAS),
  "data.sh": dumpCommands("--schema", schemas, "--use-copy", "--data-only"),
  "platform-schema.sh": dumpCommands("--schema", platformSchemas),
  "platform-data.sh": dumpCommands("--schema", "supabase_migrations", "--use-copy", "--data-only"),
  "dump-row-counts.awk": readFileSync(
    path.join(root, ".github/backup/dump-row-counts.awk"),
    "utf8"
  ),
  "merge-row-counts.awk": readFileSync(
    path.join(root, ".github/backup/merge-row-counts.awk"),
    "utf8"
  ),
  "run.sh": inContainer,
};
// The scripts travel through an environment variable, so nothing is written here.
const unpack = Object.keys(files)
  .map((name, index) => `printf '%s' "$FILE_${index}" | base64 -d > /in/${name}`)
  .join(" && ");
const password = await askPassword();
if (!password) stop("No password given.");

mkdirSync(folder, { recursive: true });
const stamp = new Date().toISOString().replace(/[-:]|\.\d+/g, "");
const target = path.join(folder, `verifymzansi-db-${stamp}.tar.gz.gpg`);
const partial = `${target}.partial`;
const env = {
  ...process.env,
  PGPASSWORD: password,
  PGHOST: host,
  PGPORT: "5432",
  PGUSER: user,
  PGDATABASE: options.database,
  PGSSLMODE: options.network ? "prefer" : "require",
  PGCONNECT_TIMEOUT: "15",
  SCHEMAS: schemas,
  PLATFORM: platformSchemas,
  PROJECT: project,
  ...Object.fromEntries(
    Object.values(files).map((text, index) => [
      `FILE_${index}`,
      Buffer.from(text.replaceAll("\r\n", "\n")).toString("base64"),
    ])
  ),
};
const passed = Object.keys(env).filter((name) =>
  /^(PG[A-Z]+|SCHEMAS|PLATFORM|PROJECT|FILE_\d+)$/.test(name)
);
const dump = spawn(
  "docker",
  [
    ...["run", "--rm", "--entrypoint", "bash", "--tmpfs", "/work", "--tmpfs", "/in"],
    ...["--mount", `type=bind,source=${root},target=/repo,readonly`],
    ...(options.network ? ["--network", options.network] : []),
    ...passed.flatMap((name) => ["-e", name]),
    ...[IMAGE, "-c", `${unpack} && bash /in/run.sh`],
  ],
  { env, stdio: ["ignore", "pipe", "inherit"] }
);
const seal = spawn(gpg, sealing, { stdio: ["pipe", "pipe", "inherit"] });
const ended = (child) => new Promise((resolve) => child.on("close", resolve));
const [dumped, sealed] = await Promise.all([
  ended(dump),
  ended(seal),
  pipeline(dump.stdout, seal.stdin).catch(() => {}),
  pipeline(seal.stdout, createWriteStream(partial)),
]);
if (dumped !== 0 || sealed !== 0)
  stop(
    `The backup FAILED and nothing usable was stored (${partial} is incomplete).\n` +
      "The reason is above. A refused login can mean this computer's address is not on the project's list:\n" +
      "RUNBOOK, Database login addresses."
  );
renameSync(partial, target);
console.log(`Backup stored: ${target} (${statSync(target).size} bytes, encrypted).`);
console.log("Copy it to a second place, for example a USB stick kept elsewhere.");
// The privacy page says backups are kept for 35 days; only R2 deletes by itself.
const deleteOn = new Date(Date.now() + 35 * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
console.log(
  `Delete this file and every copy of it on ${deleteOn} (35 days, as the privacy page says).`
);
