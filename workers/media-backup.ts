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
 * - missing or older in the backup: copied (`public/<key>`, `private/<key>`);
 * - gone from the website: moved to `removed/<day>/...` and deleted 30 days
 *   later. So a mistake that deletes files can be undone for 30 days, and what
 *   people delete is out of the backup within the 35 days the privacy page
 *   gives for backups.
 * A finished walk rests until the next day.
 *
 * "restore": copies back every file the website no longer has, once. It never
 * replaces or deletes a file. MEDIA_RESTORE_REMOVED_SINCE (a day) also brings
 * back what was removed from that day on.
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
const PROGRESS_KEY = "state/progress.json";
const RESTORE_KEY = "state/restore.json";
/** (Not exported: workerd takes only handlers and functions.) Removed files stay this long; with a day's walk, inside the 35 days promised. */
const KEEP_REMOVED_DAYS = 30;
const DAY_MS = 86_400_000;
/** The next walk starts this long after the last one started. */
const WALK_EVERY_MS = 20 * 60 * 60 * 1000;
const PAGE = 500;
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

/** Copies one file with its type and other details; false when it is gone. */
async function copy(from: R2Bucket, key: string, to: R2Bucket, toKey: string): Promise<boolean> {
  const file = await from.get(key);
  if (!file) return false;
  await to.put(toKey, file.body, {
    httpMetadata: file.httpMetadata,
    customMetadata: file.customMetadata,
  });
  return true;
}

/** Every backup object after `after`, up to and with `last` (or to the end). */
async function listBackup(backup: R2Bucket, prefix: string, after: string, last: string | null) {
  const found: R2Object[] = [];
  let startAfter = prefix + after;
  for (;;) {
    const page = await backup.list({ prefix: prefix + PREFIX, startAfter, limit: PAGE });
    for (const object of page.objects) {
      if (last !== null && object.key > prefix + last) return found;
      found.push(object);
    }
    if (!page.truncated || page.objects.length === 0) return found;
    startAfter = page.objects.at(-1)!.key;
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

/** Deletes removed files whose 30 days are over. Oldest day first. */
async function sweepRemoved(backup: R2Bucket, now: number): Promise<number> {
  const keepFrom = new Date(now - KEEP_REMOVED_DAYS * DAY_MS).toISOString().slice(0, 10);
  let swept = 0;
  for (;;) {
    const page = await backup.list({ prefix: REMOVED, limit: 1000 });
    const over = page.objects
      .map((object) => object.key)
      .filter((key) => key.slice(REMOVED.length, REMOVED.length + 10) < keepFrom);
    if (over.length) await backup.delete(over);
    swept += over.length;
    if (!page.truncated || over.length < page.objects.length) return swept;
  }
}

/**
 * One run: at most `limits.files` files or `limits.runMs`, then the place is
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

  await sweepRemoved(backup, now);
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
    const last = page.truncated ? page.objects.at(-1)!.key : null;
    const there = new Map(page.objects.map((object) => [prefix + object.key, object]));
    const here = new Map(
      (await listBackup(backup, prefix, walk.after, last)).map((object) => [object.key, object])
    );
    const tasks: Array<() => Promise<void>> = [];
    for (const [backupKey, object] of there) {
      const saved = here.get(backupKey);
      // The same name with newer or other content is copied again.
      if (saved && saved.size === object.size && saved.uploaded >= object.uploaded) continue;
      tasks.push(async () => {
        if (await copy(from, object.key, backup, backupKey)) walk.copied++;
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
  /** The day asked for; another one starts the restore again. */
  removedSince: string;
  /** The part of the backup being read, and the last file done in it. */
  part: number;
  after: string;
  restored: number;
  finishedAt: string | null;
};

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
  const parts = [
    ...SOURCES.map((source) => ({ prefix: `${source}/${PREFIX}`, from: "" })),
    ...(removedSince ? [{ prefix: REMOVED, from: REMOVED + removedSince }] : []),
  ];
  const until = clock() + limits.runMs;
  const kept = await (await backup.get(RESTORE_KEY))?.json<Restore>();
  const restore: Restore =
    kept?.removedSince === removedSince
      ? kept
      : { removedSince, part: 0, after: "", restored: 0, finishedAt: null };

  let files = 0;
  while (!restore.finishedAt && files < limits.files && clock() < until) {
    const { prefix, from } = parts[restore.part]!;
    const startAfter = restore.after || from;
    const page = await backup.list({
      prefix,
      limit: PAGE,
      ...(startAfter ? { startAfter } : {}),
    });
    await inParallel(
      page.objects.map(({ key }) => async () => {
        const [, source, original] =
          /^(?:removed\/[\d-]+\/)?(public|private)\/(.+)$/.exec(key) ?? [];
        if (!original) return;
        const to = buckets[source as Source];
        if (await to.head(original)) return;
        if (await copy(backup, key, to, original)) restore.restored++;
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
      console.log(JSON.stringify({ message: "media restore", ...(await runMediaRestore(env)) }));
      return;
    }
    if (mode !== "backup") throw new Error("MEDIA_BACKUP_MODE must be off, backup or restore");
    const { walk, complete } = await runMediaBackup(env);
    console.log(JSON.stringify({ message: "media backup", walk, complete }));
    if (complete && Date.now() - Date.parse(complete.finishedAt) < 2 * DAY_MS)
      await sendHeartbeat("media-backup", env.HEARTBEAT_URL_MEDIA_BACKUP);
  },
};

export default worker;
