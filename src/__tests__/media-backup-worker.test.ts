/** @vitest-environment node */
import type { R2Bucket } from "@cloudflare/workers-types";
import { beforeEach, describe, expect, it, vi } from "vitest";
import worker, {
  runMediaBackup,
  runMediaRestore,
  type MediaBackupEnv,
} from "../../workers/media-backup";

// Days, long lists and interrupted runs, on a bucket kept in memory. The same
// Worker runs on Cloudflare's own local R2 in scripts/check-media-backup-runtime.mjs.
const DAY = 86_400_000;
const KEEP_REMOVED_DAYS = 30;
const START = Date.parse("2027-03-01T10:41:00Z");
let now = START;

type Stored = { text: string; uploaded: Date; customMetadata: Record<string, string> };

class MemoryBucket {
  files = new Map<string, Stored>();
  failOn: string | null = null;
  puts = 0;
  /** Something else stores a file just before the next put of this name. */
  race: string | null = null;
  async put(
    key: string,
    body: unknown,
    options: { customMetadata?: Record<string, string>; onlyIf?: { etagDoesNotMatch: string } } = {}
  ) {
    if (key === this.failOn) throw new Error("storage refused");
    if (key === this.race) {
      this.race = null;
      await this.put(key, "just stored");
    }
    if (options.onlyIf && this.files.has(key)) return null;
    this.puts++;
    const customMetadata = options.customMetadata ?? {};
    this.files.set(key, { text: String(body), uploaded: new Date(now), customMetadata });
    return this.about(key, this.files.get(key)!);
  }
  async get(key: string) {
    const file = this.files.get(key);
    return file
      ? {
          ...this.about(key, file),
          body: file.text,
          json: async () => JSON.parse(file.text),
          text: async () => file.text,
        }
      : null;
  }
  async head(key: string) {
    const file = this.files.get(key);
    return file ? this.about(key, file) : null;
  }
  async delete(keys: string | string[]) {
    for (const key of [keys].flat()) this.files.delete(key);
  }
  async list({ prefix = "", startAfter = "", limit = 1000 }) {
    const keys = [...this.files.keys()]
      .filter((key) => key.startsWith(prefix) && key > startAfter)
      .sort();
    const objects = keys.slice(0, limit).map((key) => this.about(key, this.files.get(key)!));
    return { objects, truncated: keys.length > limit };
  }
  about(key: string, { text, uploaded, customMetadata }: Stored) {
    return { key, size: text.length, uploaded, customMetadata, etag: `etag of ${text}` };
  }
  /** Every file but the Worker's own notes. */
  get keys() {
    return [...this.files.keys()].filter((key) => !key.startsWith("state/")).sort();
  }
}

let site: MemoryBucket, originals: MemoryBucket, backup: MemoryBucket, env: MediaBackupEnv;
const small = { files: 1, runMs: 60_000 };
const big = { files: 100_000, runMs: 60_000 };
const run = (limits = big) => runMediaBackup(env, now, limits, () => now);
/** The list the owner makes from the database. */
const allow = (...lines: string[]) =>
  backup.put("state/allowed.txt", [`total ${lines.length}`, ...lines].join("\n"));
const number = (n: number) => String(n).padStart(5, "0");

beforeEach(() => {
  now = START;
  [site, originals, backup] = [new MemoryBucket(), new MemoryBucket(), new MemoryBucket()];
  env = {
    PUBLIC_MEDIA: site as unknown as R2Bucket,
    PRIVATE_MEDIA: originals as unknown as R2Bucket,
    BACKUP: backup as unknown as R2Bucket,
  };
});

describe("photo and video backup", () => {
  it("copies more files than one list or one run holds, and finishes", async () => {
    for (let n = 0; n < 1201; n++) await site.put(`media/${number(n)}`, `photo ${n}`);
    await originals.put("media/00000", "original");
    let runs = 0;
    let progress;
    do {
      progress = await run(small);
      runs++;
      now += 3_600_000;
    } while (progress.walk && runs < 10);
    expect(runs).toBe(4);
    expect(progress.complete).toMatchObject({ copied: 1202, removed: 0 });
    expect(backup.keys).toHaveLength(1202);
    expect(backup.files.get("public/media/01200")?.text).toBe("photo 1200");
  });

  it("copies nothing twice, and rests until the next day", async () => {
    await site.put("media/a", "photo");
    await run();
    const { puts } = backup;
    now += 3_600_000;
    await site.put("media/b", "photo");
    await run();
    expect(backup.puts).toBe(puts);
    now += DAY;
    await run();
    expect(backup.keys).toEqual(["public/media/a", "public/media/b"]);
  });

  it("copies a file again when its content changed, also at the same size", async () => {
    await site.put("media/a", "one");
    await run();
    now += DAY;
    await site.put("media/a", "two");
    await run();
    expect(backup.files.get("public/media/a")?.text).toBe("two");
  });

  it(`keeps a deleted file ${KEEP_REMOVED_DAYS} days, and never past the promised 35`, async () => {
    await site.put("media/a", "photo");
    await site.put("media/b", "photo");
    await run();
    await site.delete("media/a");
    const deletedAt = now;
    let goneAt = 0;
    for (let hour = 1; hour <= 40 * 24 && !goneAt; hour++) {
      now = deletedAt + hour * 3_600_000;
      await run();
      if (!backup.keys.some((key) => key.endsWith("media/a"))) goneAt = now;
    }
    expect((goneAt - deletedAt) / DAY).toBeGreaterThanOrEqual(KEEP_REMOVED_DAYS);
    expect((goneAt - deletedAt) / DAY).toBeLessThan(35);
    expect(backup.keys).toEqual(["public/media/b"]);
  });

  it("removes files after the last one the website has, and when it has none", async () => {
    for (const name of ["a", "m", "z"]) await site.put(`media/${name}`, name);
    await run();
    now += DAY;
    await site.delete("media/z");
    await run();
    expect(backup.keys).toContain("removed/2027-03-02/public/media/z");
    now += DAY;
    await site.delete(["media/a", "media/m"]);
    await run();
    expect(backup.keys.every((key) => key.startsWith("removed/"))).toBe(true);
  });

  it("does the page again after a failed copy, and says the run failed", async () => {
    await site.put("media/a", "a");
    await site.put("media/b", "b");
    backup.failOn = "public/media/a";
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(run()).rejects.toThrow("storage refused");
    expect(error).toHaveBeenCalledWith("media backup: 1 of 2 files not done");
    error.mockRestore();
    backup.failOn = null;
    expect((await run()).complete).not.toBeNull();
    expect(backup.keys).toEqual(["public/media/a", "public/media/b"]);
  });

  it("restores over several runs, once, without replacing a file", async () => {
    for (let n = 0; n < 700; n++) await site.put(`media/${number(n)}`, `photo ${n}`);
    await run();
    site.files.clear();
    await allow(...backup.keys.map((key) => key.replace("/", " ")));
    await site.put("media/00003", "newer");
    const step = () => runMediaRestore(env, small, () => now);
    expect((await step()).finishedAt).toBeNull();
    await step();
    const done = await step();
    expect(done).toMatchObject({ restored: 699, finishedAt: expect.any(String) });
    expect(site.files.get("media/00003")?.text).toBe("newer");
    await site.delete("media/00004");
    expect(await step()).toEqual(done);
    expect(site.files.has("media/00004")).toBe(false);
  });

  it("copies content that changed while the copy was being made", async () => {
    await site.put("media/a", "one");
    await run();
    // Same size, and stored before the copy was: only its content tells.
    site.files.get("media/a")!.text = "two";
    now += DAY;
    await run();
    expect(backup.files.get("public/media/a")?.text).toBe("two");
  });

  it("restores removed files only from the day asked for", async () => {
    for (const name of ["a", "b"]) await site.put(`media/${name}`, name);
    await run();
    for (const name of ["a", "b"]) {
      now += DAY;
      await site.delete(`media/${name}`);
      await run();
    }
    await allow("public media/a", "public media/b");
    env.MEDIA_RESTORE_REMOVED_SINCE = "2027-03-03";
    await runMediaRestore(env, big, () => now);
    expect(site.keys).toEqual(["media/b"]);
    env.MEDIA_RESTORE_REMOVED_SINCE = "3 March";
    await expect(runMediaRestore(env)).rejects.toThrow("must be a day");
  });

  it("brings back only what the database still has, copies included", async () => {
    const names = [
      "kept",
      "kept.w800.webp",
      "clip",
      "clip.light.mp4",
      "deleted",
      "deleted.w800.webp",
    ];
    for (const name of names) await site.put(`media/${name}`, name);
    await run();
    site.files.clear();
    await allow("public media/kept", "public media/clip");
    const done = await runMediaRestore(env, big, () => now);
    expect(done).toMatchObject({ restored: 4, leftOut: 2 });
    expect(site.keys).toEqual(
      names
        .slice(0, 4)
        .map((name) => `media/${name}`)
        .sort()
    );
  });

  it("never makes a taken-down video public again", async () => {
    for (const name of ["taken", "taken.light.mp4", "seen"]) await site.put(`media/${name}`, name);
    await originals.put("media/original", "unconverted");
    // Taken down after the walk, and the accident took both buckets.
    await run();
    site.files.clear();
    originals.files.clear();
    await allow("private media/taken", "public media/seen", "public media/original");
    await runMediaRestore(env, big, () => now);
    expect(originals.keys).toEqual(["media/taken", "media/taken.light.mp4"]);
    expect(site.keys).toEqual(["media/seen"]);

    // Taken down after the list was made: its private copy keeps it from the public.
    await originals.put("media/seen", "seen");
    await site.delete("media/seen");
    await backup.delete("state/restore.json");
    await runMediaRestore(env, big, () => now);
    expect(site.keys).toEqual([]);
  });

  it("prefers a taken-down video's converted file to its older original", async () => {
    await originals.put("media/a", "unconverted");
    await run();
    now += DAY;
    // Converted: public at the same name, its private original deleted.
    originals.files.clear();
    await site.put("media/a", "converted");
    await run();
    site.files.clear();
    await allow("private media/a");
    env.MEDIA_RESTORE_REMOVED_SINCE = "2027-03-01";
    await runMediaRestore(env, big, () => now);
    expect(originals.files.get("media/a")?.text).toBe("converted");
    expect(site.keys).toEqual([]);
  });

  it("refuses to start without a complete list, and starts again with a new one", async () => {
    await site.put("media/a", "a");
    await site.put("media/b", "b");
    await run();
    site.files.clear();
    const step = () => runMediaRestore(env, big, () => now);
    await expect(step()).rejects.toThrow("state/allowed.txt first");
    await backup.put("state/allowed.txt", "total 2\npublic media/a");
    await expect(step()).rejects.toThrow("not complete: 1 files, total 2");
    await backup.put("state/allowed.txt", "public media/a");
    await expect(step()).rejects.toThrow("total missing");
    expect(site.keys).toEqual([]);
    // As the SQL editor saves it: a heading, quotes and Windows line ends.
    await backup.put("state/allowed.txt", 'line\r\n"total 1"\r\n"public media/a"\r\n');
    await step();
    expect(site.keys).toEqual(["media/a"]);
    await allow("public media/a", "public media/b");
    await step();
    expect(site.keys).toEqual(["media/a", "media/b"]);
  });

  it("never replaces a file stored a moment before", async () => {
    await site.put("media/a", "from the backup");
    await run();
    site.files.clear();
    await allow("public media/a");
    site.race = "media/a";
    const done = await runMediaRestore(env, big, () => now);
    expect(site.files.get("media/a")?.text).toBe("just stored");
    expect(done.restored).toBe(0);
  });

  it("brings back the newest of several removed versions", async () => {
    for (let n = 0; n < 600; n++) await site.put(`media/${number(n)}`, "first");
    await run();
    now += DAY;
    site.files.clear();
    await run();
    await site.put("media/00599", "second");
    now += DAY;
    await run();
    now += DAY;
    site.files.clear();
    await run();
    await allow("public media/00599");
    env.MEDIA_RESTORE_REMOVED_SINCE = "2027-03-02";
    await runMediaRestore(env, big, () => now);
    expect(site.files.get("media/00599")?.text).toBe("second");
    expect(site.files.get("media/00599")?.customMetadata).toEqual({});
  });

  it("keeps the version a changed file replaced for 30 days, and restores it only by hand", async () => {
    await site.put("media/a", "good");
    await run();
    now += DAY;
    await site.put("media/a", "bad!");
    await run();
    expect(backup.files.get("replaced/2027-03-02/public/media/a")?.text).toBe("good");
    await site.delete("media/a");
    await allow("public media/a");
    env.MEDIA_RESTORE_REMOVED_SINCE = "2027-03-01";
    await runMediaRestore(env, big, () => now);
    expect(site.files.get("media/a")?.text).toBe("bad!");
    now += 32 * DAY;
    await run();
    expect(backup.keys).toEqual(["public/media/a"]);
  });

  it("spreads a mass deletion over runs, and still copies what is new", async () => {
    for (let n = 0; n < 5000; n++) await site.put(`media/${number(n)}`, "photo");
    await run();
    now += DAY;
    site.files.clear();
    for (const name of ["00000a", "04999a", "99999"]) await site.put(`media/${name}`, "new");
    let runs = 0;
    let progress;
    do {
      const { puts } = backup;
      progress = await run({ files: 1500, runMs: 60_000 });
      expect(backup.puts - puts).toBeLessThan(2600);
      runs++;
      now += 3_600_000;
    } while (progress.walk && runs < 20);
    expect(runs).toBe(3);
    expect(progress.complete).toMatchObject({ copied: 3, removed: 5000 });
    expect(backup.keys.filter((key) => key.startsWith("public/"))).toEqual([
      "public/media/00000a",
      "public/media/04999a",
      "public/media/99999",
    ]);
  });

  it("writes no file name to the log", async () => {
    for (let n = 0; n < 5; n++) await site.put(`media/${number(n)}`, "photo");
    const log = vi.spyOn(console, "log").mockImplementation(() => {});
    const context = { waitUntil: vi.fn(), passThroughOnException: vi.fn() };
    const event = { cron: "41 * * * *", scheduledTime: now };
    await worker.scheduled!(event, { ...env, MEDIA_BACKUP_MODE: "backup" }, context);
    await allow("public media/00001");
    await worker.scheduled!(event, { ...env, MEDIA_BACKUP_MODE: "restore" }, context);
    expect(log).toHaveBeenCalledTimes(2);
    expect(log.mock.calls.join()).not.toContain("media/");
    log.mockRestore();
  });

  it("does nothing at all unless it is switched on", async () => {
    await site.put("media/a", "photo");
    const context = { waitUntil: vi.fn(), passThroughOnException: vi.fn() };
    const event = { cron: "41 * * * *", scheduledTime: now };
    await worker.scheduled!(event, env, context);
    await worker.scheduled!(event, { ...env, MEDIA_BACKUP_MODE: "off" }, context);
    expect(backup.files.size).toBe(0);
    await expect(
      worker.scheduled!(event, { ...env, MEDIA_BACKUP_MODE: "true" }, context)
    ).rejects.toThrow("off, backup or restore");
  });
});
