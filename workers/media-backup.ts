import type { R2Bucket, R2Object } from "@cloudflare/workers-types";
import { sendHeartbeat } from "./heartbeat";
import type { ScheduledWorker } from "./handler-types";

/**
 * A second copy of every photo and video people posted, in a bucket of its own
 * that the website cannot reach. PREPARED, NOT RUNNING: it is not part of the
 * release, its bucket does not exist, and MEDIA_BACKUP_MODE is "off". Turning it
 * on, restoring and the cost: docs/RUNBOOK.md, "Photo and video backup".
 *
 * "backup": every hour it walks the files of the two source buckets in the order of their
 * names, beside the backup's own list, and carries on where it stopped:
 * - missing in the backup, or other content than the copy was made of (its ETag
 *   is kept with the copy): copied (`public/<key>`, `private/<key>`);
 *   the version it replaces is kept 30 days in `replaced/<day>/...`, which no
 *   restore reads by itself: it may be the upload before its place was removed;
 * - gone from the website: moved to `removed/<day>/...` and deleted 30 days
 *   later. So a mistake that deletes files can be undone for 30 days, and what
 *   people delete is out of the backup within the 35 days the privacy page
 *   gives for backups.
 * A finished walk rests until the next day.
 *
 * "restore": copies back the files the website no longer has, once. The backup
 * is up to a day behind the website, so it cannot say by itself what was deleted
 * or taken down since. The database does: only files on `state/allowed.txt`, a
 * list made from it (RUNBOOK), come back, and only into the bucket named there.
 * So a taken-down video can return to the private bucket, never to the public
 * one. No file is ever replaced or deleted. MEDIA_RESTORE_REMOVED_SINCE (a day)
 * also reads what was removed from that day on, the newest version first.
 *
 * ID photos and business documents
 * (`evidence/`) are never copied: they are deleted 30 days after the decision.
 */
export interface MediaBackupEnv {
  /** "off", "backup" or "restore"; anything else is refused. */
  MEDIA_BACKUP_MODE?: string;
  /** Restore only: also what was removed from this day (YYYY-MM-DD) on. */
  MEDIA_RESTORE_REMOVED_SINCE?: string;
  PUBLIC_MEDIA: R2Bucket;
  PRIVATE_MEDIA: R2Bucket;
  BACKUP: R2Bucket;
  HEARTBEAT_URL_MEDIA_BACKUP?: string;
}

const SOURCES = ["public", "private"] as const;
type Source = (typeof SOURCES)[number];
const PREFIX = "media/";
const REMOVED = "removed/";
const REPLACED = "replaced/";
const PROGRESS_KEY = "state/progress.json";
const RESTORE_KEY = "state/restore.json";
const ALLOWED_KEY = "state/allowed.txt";
/** Kept with each copy: the ETag of the website file it was made of. */
const SOURCE_ETAG = "backup-source-etag";
/** (Not exported: workerd takes only handlers and functions.) Removed and
 * replaced files stay this long; with a day's walk, inside the 35 days promised. */
const KEEP_REMOVED_DAYS = 30;
const DAY_MS = 86_400_000;
/** The next walk starts this long after the last one started. */
const WALK_EVERY_MS = 20 * 60 * 60 * 1000;
const PAGE = 500;
/** The most backup files compared at once: after a mass deletion there are far
 * more of them than files on the website, and the run's limits must still hold. */
const BACKUP_AT_ONCE = 1000;
const AT_ONCE = 6;

/** Limits of one run: well inside 10,000 subrequests and a 15-minute cron run. */
export type RunLimits = { files: number; runMs: number };
const LIMITS: RunLimits = { files: 1500, runMs: 10 * 60_000 };

export type Progress = {
  /** The walk under way; null when the last one is complete. */
  walk: {
    startedAt: string;
    source: Source;
    after: string;
    copied: number;
    removed: number;
  } | null;
  /** The last complete walk: every file of the website had its copy then. */
  complete: { startedAt: string; finishedAt: string; copied: number; removed: number } | null;
};

async function readProgress(bucket: R2Bucket): Promise<Progress> {
  const kept = await bucket.get(PROGRESS_KEY);
  return kept ? await kept.json<Progress>() : { walk: null, complete: null };
}

/** Copies one file with its type and other details; false when it is gone. "save"
 * notes which version it was; "bring back" drops that note and never replaces a
 * file: R2 itself refuses, so one stored a moment before is safe too. */
async function copy(
  from: R2Bucket,
  key: string,
  to: R2Bucket,
  toKey: string,
  how: "save" | "keep" | "bring back" = "keep"
): Promise<boolean> {
  const file = await from.get(key);
  if (!file) return false;
  const { [SOURCE_ETAG]: _noted, ...own } = file.customMetadata ?? {};
  const stored = await to.put(toKey, file.body, {
    httpMetadata: file.httpMetadata,
    customMetadata:
      how === "save"
        ? { ...own, [SOURCE_ETAG]: file.etag }
        : how === "bring back"
          ? own
          : file.customMetadata,
    ...(how === "bring back" ? { onlyIf: { etagDoesNotMatch: "*" } } : {}),
  });
  return stored !== null;
}

/** The backup objects after `after`, up to and with `last` (or to the end), and
 * how far that reached: earlier than `last` when there are too many for once. */
async function listBackup(backup: R2Bucket, prefix: string, after: string, last: string | null) {
  const found: R2Object[] = [];
  let startAfter = prefix + after;
  for (;;) {
    const page = await backup.list({
      prefix: prefix + PREFIX,
      startAfter,
      limit: PAGE,
      include: ["customMetadata"],
    });
    for (const object of page.objects) {
      if (last !== null && object.key > prefix + last) return { found, last };
      found.push(object);
    }
    if (!page.truncated || page.objects.length === 0) return { found, last };
    startAfter = page.objects.at(-1)!.key;
    if (found.length >= BACKUP_AT_ONCE) return { found, last: startAfter.slice(prefix.length) };
  }
}

/** Runs the tasks a few at a time; every one is tried, then the first error is thrown. */
async function inParallel(tasks: Array<() => Promise<void>>) {
  const errors: unknown[] = [];
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(AT_ONCE, tasks.length) }, async () => {
      while (next < tasks.length) {
        const task = tasks[next++]!;
        await task().catch((error: unknown) => errors.push(error));
      }
    })
  );
  if (errors.length) {
    console.error(`media backup: ${errors.length} of ${tasks.length} files not done`);
    throw errors[0];
  }
}

/** Deletes the files under `prefix` whose 30 days are over. Oldest day first. */
async function sweep(backup: R2Bucket, prefix: string, now: number): Promise<void> {
  const keepFrom = new Date(now - KEEP_REMOVED_DAYS * DAY_MS).toISOString().slice(0, 10);
  for (;;) {
    const page = await backup.list({ prefix, limit: 1000 });
    const over = page.objects
      .map((object) => object.key)
      .filter((key) => key.slice(prefix.length, prefix.length + 10) < keepFrom);
    if (over.length) await backup.delete(over);
    if (!page.truncated || over.length < page.objects.length) return;
  }
}

/**
 * One run: about `limits.files` files or `limits.runMs`, then the place is
 * kept for the next one. The place moves on only when a page is done, so a run
 * that fails or is cut off does that page again and loses nothing.
 */
export async function runMediaBackup(
  env: MediaBackupEnv,
  now = Date.now(),
  limits: RunLimits = LIMITS,
  clock: () => number = Date.now
): Promise<Progress> {
  const { BACKUP: backup } = env;
  const buckets: Record<Source, R2Bucket> = {
    public: env.PUBLIC_MEDIA,
    private: env.PRIVATE_MEDIA,
  };
  const until = clock() + limits.runMs;
  const progress = await readProgress(backup);
  const save = () => backup.put(PROGRESS_KEY, JSON.stringify(progress));

  await sweep(backup, REMOVED, now);
  await sweep(backup, REPLACED, now);
  if (!progress.walk) {
    const last = progress.complete ? Date.parse(progress.complete.startedAt) : 0;
    if (now - last < WALK_EVERY_MS) return progress;
    progress.walk = {
      startedAt: new Date(now).toISOString(),
      source: SOURCES[0],
      after: "",
      copied: 0,
      removed: 0,
    };
  }

  const walk = progress.walk;
  const today = new Date(now).toISOString().slice(0, 10);
  let files = 0;
  while (files < limits.files && clock() < until) {
    const from = buckets[walk.source];
    const prefix = `${walk.source}/`;
    const page = await from.list({
      prefix: PREFIX,
      limit: PAGE,
      ...(walk.after ? { startAfter: walk.after } : {}),
    });
    const listed = await listBackup(
      backup,
      prefix,
      walk.after,
      page.truncated ? page.objects.at(-1)!.key : null
    );
    const { last } = listed;
    const there = new Map(
      page.objects
        .filter((object) => last === null || object.key <= last)
        .map((object) => [prefix + object.key, object])
    );
    const here = new Map(listed.found.map((object) => [object.key, object]));
    const tasks: Array<() => Promise<void>> = [];
    for (const [backupKey, object] of there) {
      const saved = here.get(backupKey);
      // The same name with other content is copied again.
      if (saved && saved.customMetadata?.[SOURCE_ETAG] === object.etag) continue;
      tasks.push(async () => {
        if (saved) await copy(backup, backupKey, backup, `${REPLACED}${today}/${backupKey}`);
        if (await copy(from, object.key, backup, backupKey, "save")) walk.copied++;
      });
    }
    for (const backupKey of here.keys()) {
      if (there.has(backupKey)) continue;
      tasks.push(async () => {
        await copy(backup, backupKey, backup, `${REMOVED}${today}/${backupKey}`);
        await backup.delete(backupKey);
        walk.removed++;
      });
    }
    await inParallel(tasks);
    files += tasks.length;

    if (last !== null) walk.after = last;
    else if (walk.source !== SOURCES[1]) {
      walk.source = SOURCES[1];
      walk.after = "";
    } else {
      const { startedAt, copied, removed } = walk;
      progress.complete = {
        startedAt,
        finishedAt: new Date(clock()).toISOString(),
        copied,
        removed,
      };
      progress.walk = null;
    }
    await save();
    if (!progress.walk) break;
  }
  return progress;
}

export type Restore = {
  /** The day asked for and the version of the list; another one of either starts
   * the restore again (what is back already stays as it is). */
  removedSince: string;
  list: string;
  startedAt: string;
  /** The part of the backup being read, and the last file done in it. */
  part: number;
  after: string;
  restored: number;
  /** Missing on the website, but not on the list (for that bucket). */
  leftOut: number;
  finishedAt: string | null;
};

/** The database's name for a file: without the ending of its smaller or
 * converted copies (src/lib/media/variant-keys.ts, video-copies.ts). */
const nameOf = (key: string) =>
  key.replace(/\.(?:w\d+\.webp|(?:light|hd)\.mp4)$/, "").replace(/\.[^./]+$/, "");

/** `state/allowed.txt`: "public media/..." or "private media/..." a line, and
 * "total <n>", so that a list cut short is refused instead of half used. */
async function readAllowed(backup: R2Bucket) {
  const file = await backup.get(ALLOWED_KEY);
  if (!file) throw new Error(`Put the list of the RUNBOOK in ${ALLOWED_KEY} first`);
  const allowed = new Map<string, Source>();
  let total: number | null = null;
  let lines = 0;
  for (const line of (await file.text()).split("\n")) {
    const [, word, rest] = /^"?(public|private|total) ([^\s"]+)"?\s*$/.exec(line) ?? [];
    if (word === "total") total = Number(rest);
    else if (word && rest?.startsWith(PREFIX)) {
      lines++;
      const name = nameOf(rest);
      // Named for both buckets: the private one is always safe.
      if (allowed.get(name) !== "private") allowed.set(name, word as Source);
    }
  }
  if (total === null || total !== lines)
    throw new Error(`${ALLOWED_KEY} is not complete: ${lines} files, total ${total ?? "missing"}`);
  return { allowed, version: file.etag };
}

/** Copies back the files the website no longer has, a run at a time. */
export async function runMediaRestore(
  env: MediaBackupEnv,
  limits: RunLimits = LIMITS,
  clock: () => number = Date.now
): Promise<Restore> {
  const { BACKUP: backup } = env;
  const removedSince = env.MEDIA_RESTORE_REMOVED_SINCE ?? "";
  if (removedSince && !/^\d{4}-\d{2}-\d{2}$/.test(removedSince))
    throw new Error("MEDIA_RESTORE_REMOVED_SINCE must be a day, such as 2027-03-31");
  const buckets: Record<Source, R2Bucket> = {
    public: env.PUBLIC_MEDIA,
    private: env.PRIVATE_MEDIA,
  };
  const { allowed, version } = await readAllowed(backup);
  const until = clock() + limits.runMs;
  const kept = await (await backup.get(RESTORE_KEY))?.json<Restore>();
  const restore: Restore =
    kept?.removedSince === removedSince && kept.list === version
      ? kept
      : {
          removedSince,
          list: version,
          startedAt: new Date(clock()).toISOString(),
          part: 0,
          after: "",
          restored: 0,
          leftOut: 0,
          finishedAt: null,
        };
  // Newest version first, because the first one back stays: the current copies,
  // then the removed ones from the last day to the first.
  const days: string[] = [];
  const started = Date.parse(restore.startedAt);
  for (let n = 0; removedSince && n <= KEEP_REMOVED_DAYS + 5; n++) {
    const day = new Date(started - n * DAY_MS).toISOString().slice(0, 10);
    if (day >= removedSince) days.push(`${REMOVED}${day}/`);
  }
  // Of one day, private first: of a taken-down video, that copy is the right one.
  const parts = ["", ...days].flatMap((folder) =>
    (["private", "public"] as const).map((source) => ({ source, folder: `${folder}${source}/` }))
  );

  let files = 0;
  while (!restore.finishedAt && files < limits.files && clock() < until) {
    const { source, folder } = parts[restore.part]!;
    const page = await backup.list({
      prefix: folder + PREFIX,
      limit: PAGE,
      ...(restore.after ? { startAfter: restore.after } : {}),
    });
    await inParallel(
      page.objects.map(({ key }) => async () => {
        const original = key.slice(folder.length);
        const place = allowed.get(nameOf(original));
        // Also when it was taken down since the list was made: then it is private.
        if (await buckets.private.head(original)) return;
        if (place !== "private" && (await buckets.public.head(original))) return;
        // A private file is never made public, whatever the list says.
        if (!place || (place === "public" && source === "private")) restore.leftOut++;
        else if (await copy(backup, key, buckets[place], original, "bring back"))
          restore.restored++;
      })
    );
    files += page.objects.length;
    if (page.truncated) restore.after = page.objects.at(-1)!.key;
    else {
      restore.part++;
      restore.after = "";
      if (restore.part === parts.length) restore.finishedAt = new Date(clock()).toISOString();
    }
    await backup.put(RESTORE_KEY, JSON.stringify(restore));
  }
  return restore;
}

const worker: ScheduledWorker<MediaBackupEnv> = {
  /** A failed run throws, so Cloudflare marks it failed and no heartbeat goes
   * out; nor does one while no walk has finished for two days. */
  async scheduled(_event, env) {
    const mode = env.MEDIA_BACKUP_MODE ?? "off";
    if (mode === "off") return;
    if (mode === "restore") {
      const { part, restored, leftOut, finishedAt } = await runMediaRestore(env);
      console.log(
        JSON.stringify({ message: "media restore", part, restored, leftOut, finishedAt })
      );
      return;
    }
    if (mode !== "backup") throw new Error("MEDIA_BACKUP_MODE must be off, backup or restore");
    const { walk, complete } = await runMediaBackup(env);
    // Counts only: the names of people's files do not belong in a log.
    const { after: _name, ...step } = walk ?? { after: "" };
    console.log(JSON.stringify({ message: "media backup", walk: walk && step, complete }));
    if (complete && Date.now() - Date.parse(complete.finishedAt) < 2 * DAY_MS)
      await sendHeartbeat("media-backup", env.HEARTBEAT_URL_MEDIA_BACKUP);
  },
};

export default worker;
