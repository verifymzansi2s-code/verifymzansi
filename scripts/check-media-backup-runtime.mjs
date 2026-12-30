// Runs the photo and video backup (workers/media-backup.ts) in workerd with
// Cloudflare's own local R2, on made-up files: off does nothing; a backup copies
// photos and videos with their type and never an ID photo; a deleted file moves
// to removed/; a restore brings files back and replaces nothing.
// Isolated folder, no Cloudflare account or network. Rules for days and long
// lists: src/__tests__/media-backup-worker.test.ts.
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { createTestHarness } from "wrangler";
import { parse } from "smol-toml";

const config = parse(await readFile("wrangler.media-backup.toml", "utf8"));
const mode = config.vars.MEDIA_BACKUP_MODE;
assert.ok(
  ["off", "backup"].includes(mode),
  "a restore is never left switched on in the repository"
);
// Turning it on takes more than the switch (RUNBOOK, "Photo and video backup"):
// otherwise nobody deploys it, puts it back or sees what it costs.
if (mode === "backup") {
  const site = parse(await readFile("wrangler.toml", "utf8"));
  assert.match(site.vars.STORAGE_WATCH_BUCKETS, /verifymzansi-media-backup/);
  for (const file of [".github/workflows/deploy.yml", "scripts/release-rollback.mjs"])
    assert.match(await readFile(file, "utf8"), /wrangler\.media-backup\.toml/, file);
}
assert.equal(config.workers_dev, false);
assert.equal(config.preview_urls, false);
assert.equal(config.routes, undefined);

const sandbox = await mkdtemp(path.join(tmpdir(), "vm-media-backup-"));
const worker = (mode, vars = {}) => ({
  config: {
    name: `media-${mode}${Object.keys(vars).length ? "-removed" : ""}`,
    main: path.resolve(config.main),
    compatibility_date: config.compatibility_date,
    compatibility_flags: config.compatibility_flags,
    // The same three local buckets for every mode.
    r2_buckets: config.r2_buckets,
    vars: { MEDIA_BACKUP_MODE: mode, ...vars },
  },
});
const today = new Date().toISOString().slice(0, 10);
const server = createTestHarness({
  root: sandbox,
  workers: [
    worker("off"),
    worker("backup"),
    worker("restore"),
    worker("restore", { MEDIA_RESTORE_REMOVED_SINCE: today }),
    worker("wrong"),
  ],
});
try {
  await server.listen();
  const run = async (name) =>
    (
      await server
        .getWorker(`media-${name}`)
        .scheduled({ cron: config.triggers.crons[0], scheduledTime: new Date() })
    ).outcome;
  const { PUBLIC_MEDIA, PRIVATE_MEDIA, BACKUP } = await server.getWorker("media-off").getEnv();
  const keys = async (bucket) =>
    (await bucket.list()).objects.map(({ key }) => key).filter((key) => !key.startsWith("state/"));
  const text = async (bucket, key) => (await bucket.get(key))?.text();

  const photo = { httpMetadata: { contentType: "image/webp", cacheControl: "max-age=60" } };
  await PUBLIC_MEDIA.put("media/a", "photo a", photo);
  await PUBLIC_MEDIA.put("media/b", "photo b", photo);
  await PRIVATE_MEDIA.put("media/c", "original c", { customMetadata: { sha: "1" } });
  await PRIVATE_MEDIA.put("evidence/case/id", "an ID photo");

  assert.equal(await run("off"), "ok");
  assert.deepEqual(await keys(BACKUP), [], "off copies nothing");
  assert.equal(await run("wrong"), "exception", "an unknown mode is refused");

  assert.equal(await run("backup"), "ok");
  const all = ["private/media/c", "public/media/a", "public/media/b"];
  assert.deepEqual(await keys(BACKUP), all, "photos and videos only, never an ID photo");
  const saved = await BACKUP.head("public/media/a");
  assert.equal(saved.httpMetadata.contentType, "image/webp");
  assert.equal(saved.httpMetadata.cacheControl, "max-age=60");
  assert.equal((await BACKUP.head("private/media/c")).customMetadata.sha, "1");

  // Files lost on the website, one with a newer version in the same place.
  await PUBLIC_MEDIA.delete("media/a");
  await PRIVATE_MEDIA.delete("media/c");
  await PUBLIC_MEDIA.put("media/b", "photo b, newer");
  assert.equal(await run("restore"), "exception", "no restore without the database's list");
  const allow = (...lines) =>
    BACKUP.put("state/allowed.txt", [`total ${lines.length}`, ...lines].join("\n"));
  await allow("public media/a", "public media/b", "private media/c");
  assert.equal(await run("restore"), "ok");
  assert.equal(await text(PUBLIC_MEDIA, "media/a"), "photo a");
  assert.equal(
    (await PUBLIC_MEDIA.head("media/a")).httpMetadata.contentType,
    "image/webp",
    "a restored photo opens as a photo"
  );
  assert.deepEqual((await PUBLIC_MEDIA.head("media/a")).customMetadata, {});
  assert.equal(await text(PRIVATE_MEDIA, "media/c"), "original c");
  assert.equal(await text(PUBLIC_MEDIA, "media/b"), "photo b, newer", "nothing is replaced");

  // R2 itself refuses to replace a file, which is what the restore relies on.
  const onlyIf = { etagDoesNotMatch: "*" };
  assert.equal(await PUBLIC_MEDIA.put("media/b", "older", { onlyIf }), null);
  assert.equal(await text(PUBLIC_MEDIA, "media/b"), "photo b, newer");

  // A deletion reaches the backup on the next walk, and can be undone.
  await BACKUP.delete("state/progress.json");
  await PUBLIC_MEDIA.delete("media/a");
  assert.equal(await run("backup"), "ok");
  assert.equal(await BACKUP.head("public/media/a"), null);
  assert.equal(await text(BACKUP, `removed/${today}/public/media/a`), "photo a");
  assert.equal(await text(BACKUP, "public/media/b"), "photo b, newer", "newer content is copied");
  assert.equal(
    await text(BACKUP, `replaced/${today}/public/media/b`),
    "photo b",
    "and the version it replaced is kept"
  );
  // Taken down since: the same name now lies in the private bucket.
  await PUBLIC_MEDIA.delete("media/b");
  await PRIVATE_MEDIA.put("media/b", "photo b, newer");
  await allow("public media/a", "private media/b", "private media/c");
  assert.equal(await run("restore-removed"), "ok");
  assert.equal(await PUBLIC_MEDIA.head("media/b"), null, "a taken-down video stays private");
  assert.equal(await text(PUBLIC_MEDIA, "media/a"), "photo a");
  console.log(
    "Media backup workerd PASS: off by default; copies, removals, restores and refusals as documented."
  );
} catch (error) {
  server.debug();
  throw error;
} finally {
  await server.close();
  assert.ok(path.basename(sandbox).startsWith("vm-media-backup-"));
  await rm(sandbox, { recursive: true });
}
