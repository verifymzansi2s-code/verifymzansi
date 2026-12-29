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

type Stored = { text: string; uploaded: Date };

class MemoryBucket {
  files = new Map<string, Stored>();
  failOn: string | null = null;
  puts = 0;
  async put(key: string, body: unknown) {
    if (key === this.failOn) throw new Error("storage refused");
    this.puts++;
    this.files.set(key, { text: String(body), uploaded: new Date(now) });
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
  about(key: string, { text, uploaded }: Stored) {
    return { key, size: text.length, uploaded };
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

  it("restores removed files only from the day asked for", async () => {
    for (const name of ["a", "b"]) await site.put(`media/${name}`, name);
    await run();
    for (const name of ["a", "b"]) {
      now += DAY;
      await site.delete(`media/${name}`);
      await run();
    }
    env.MEDIA_RESTORE_REMOVED_SINCE = "2027-03-03";
    await runMediaRestore(env, big, () => now);
    expect(site.keys).toEqual(["media/b"]);
    env.MEDIA_RESTORE_REMOVED_SINCE = "3 March";
    await expect(runMediaRestore(env)).rejects.toThrow("must be a day");
  });

  it("never makes a taken-down video public again", async () => {
    for (const name of ["taken", "taken.light.mp4", "seen"]) await site.put(`media/${name}`, name);
    await run();
    // Taken down after the walk: same name, now only in the private bucket.
    for (const name of ["taken", "taken.light.mp4"]) {
      await originals.put(`media/${name}`, name);
      await site.delete(`media/${name}`);
    }
    await site.delete("media/seen");
    await runMediaRestore(env, big, () => now);
    expect(site.keys).toEqual(["media/seen"]);

    // Also when the walk had moved the public copy, and the accident took both buckets.
    now += DAY;
    await run();
    site.files.clear();
    originals.files.clear();
    await backup.delete("state/restore.json");
    env.MEDIA_RESTORE_REMOVED_SINCE = "2027-03-01";
    await runMediaRestore(env, big, () => now);
    expect(originals.keys).toEqual(["media/taken", "media/taken.light.mp4"]);
    expect(site.keys).toEqual(["media/seen"]);
  });

  it("names every file it restores, before copying it and over several runs", async () => {
    for (let n = 0; n < 700; n++) await site.put(`media/${number(n)}`, `photo ${n}`);
    await run();
    site.files.clear();
    site.failOn = "media/00002";
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    const step = () => runMediaRestore(env, small, () => now);
    await expect(step()).rejects.toThrow("storage refused");
    error.mockRestore();
    site.failOn = null;
    while (!(await step()).finishedAt);
    const named = backup.files.get("state/restored.txt")!.text.trim().split("\n");
    expect(new Set(named)).toEqual(new Set(site.keys.map((key) => `public/${key}`)));
    expect(site.keys).toHaveLength(700);
  });

  it("keeps the version a changed file replaced for 30 days, and restores it only by hand", async () => {
    await site.put("media/a", "good");
    await run();
    now += DAY;
    await site.put("media/a", "bad!");
    await run();
    expect(backup.files.get("replaced/2027-03-02/public/media/a")?.text).toBe("good");
    await site.delete("media/a");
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
