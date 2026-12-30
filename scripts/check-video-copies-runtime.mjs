// Runs the video copies Worker (workers/video-copies.ts) in workerd, from the
// claim to the finish: every video must reach the converter whole and with its
// exact size, which the converter insists on, and every copy must reach the
// website with its size. Tests with stand-ins cannot show this: only the engine
// drops the size of a stream whose length it does not know.
// Isolated folder; no Cloudflare account and nothing outside this computer.
//
//   node scripts/check-video-copies-runtime.mjs
//
// With --image it converts a real video in the real container (needs Docker):
//
//   docker build -t vm-video-copies-timing containers/video-copies
//   node scripts/check-video-copies-runtime.mjs --image vm-video-copies-timing
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { createTestHarness } from "wrangler";
import { parse } from "smol-toml";

const { values } = parseArgs({ options: { image: { type: "string" } } });
const config = parse(await readFile("wrangler.video-copies.toml", "utf8"));
const sandbox = await mkdtemp(path.join(tmpdir(), "vm-video-copies-"));
const container = `vm-video-engine-${process.pid}`;
const docker = (...args) => {
  const run = spawnSync("docker", args, { encoding: "utf8" });
  if (run.status !== 0) throw new Error(`docker ${args[0]}: ${run.stderr.trim()}`);
  return run.stdout.trim();
};
const listen = async (answer) => {
  const server = createServer((request, response) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => answer(request, response, Buffer.concat(chunks)));
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { server, address: `http://127.0.0.1:${server.address().port}` };
};

let video = randomBytes(300_000);
let convert = false;
/** What reached the converter and the website. */
const conversions = [];
const stored = [];
let finished;

const app = await listen((request, response, body) => {
  const query = new URL(request.url, "http://app").searchParams;
  const json = (value) => response.end(JSON.stringify(value));
  if (request.method === "GET") {
    response.setHeader("X-Video-Size", String(video.length));
    return response.end(video);
  }
  if (request.method === "PUT") {
    stored.push([query.get("copy"), Number(request.headers["content-length"]), body.length]);
    return json({ stored: true });
  }
  const { action, ...rest } = JSON.parse(body.toString());
  if (action === "finish") finished = rest;
  const jobs = [{ objectId: "a", claimToken: "b", sizeBytes: video.length, convert }];
  return json({ claim: { jobs }, cover: { needed: true }, health: { health: null } }[action] ?? {});
});
// The same rule as containers/video-copies/server.mjs, which --image uses itself.
const converter = await listen((request, response, body) => {
  if (request.method === "GET") return response.end("ok");
  const mode = new URL(request.url, "http://converter").searchParams.get("mode");
  const declared = Number(request.headers["content-length"] ?? "0");
  conversions.push([mode, declared, body.length]);
  response.statusCode = declared > 0 && declared === body.length ? 200 : 400;
  const copy = Buffer.alloc(1000);
  response.setHeader("Content-Length", String(copy.length));
  return response.end(copy);
});

let harness;
try {
  let converterAddress = converter.address;
  if (values.image) {
    docker(
      ...["run", "--detach", "--rm", "--name", container, "--memory", "2g"],
      ...["--publish", "127.0.0.1::8080", values.image]
    );
    converterAddress = `http://${docker("port", container, "8080").split("\n")[0]}`;
    docker(
      ...["exec", container, "ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i"],
      "testsrc2=size=720x1280:rate=30:duration=3,noise=alls=12:allf=t",
      ...["-f", "lavfi", "-i", "sine=duration=3", "-c:v", "libx264", "-preset", "ultrafast"],
      ...["-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "/tmp/source.mp4"]
    );
    docker("cp", `${container}:/tmp/source.mp4`, path.join(sandbox, "source.mp4"));
    video = await readFile(path.join(sandbox, "source.mp4"));
  }
  harness = createTestHarness({
    root: sandbox,
    workers: [
      {
        config: {
          name: "video-copies",
          main: path.resolve("scripts/fixtures/video-copies-engine.ts"),
          compatibility_date: config.compatibility_date,
          compatibility_flags: config.compatibility_flags,
          durable_objects: { bindings: [{ name: "VIDEO_COPIER", class_name: "TestCopier" }] },
          migrations: [{ tag: "v1", new_sqlite_classes: ["TestCopier"] }],
          vars: {
            APP_URL: "https://website.test",
            APP_ADDRESS: app.address,
            CONVERTER_ADDRESS: converterAddress,
            VIDEO_COPIES_SECRET: "local-test-only",
          },
        },
      },
    ],
  });
  await harness.listen();
  for (const [kind, needsConversion, modes, copies] of [
    ["a kept upload", false, ["clean", "light"], ["hd", "light"]],
    ["a video to convert", true, ["hd", "cover", "light"], ["hd", "cover", "light"]],
  ]) {
    convert = needsConversion;
    finished = undefined;
    conversions.length = 0;
    stored.length = 0;
    const { outcome } = await harness
      .getWorker("video-copies")
      .scheduled({ cron: "* * * * *", scheduledTime: new Date(Date.UTC(2026, 11, 2, 10, 31)) });
    assert.equal(outcome, "ok", kind);
    if (!values.image)
      assert.deepEqual(
        conversions,
        modes.map((mode) => [mode, video.length, video.length]),
        `${kind}: the converter gets the whole video and its size`
      );
    assert.equal(finished?.outcome, "done", `${kind}: ${JSON.stringify(finished)}`);
    assert.deepEqual(
      stored.map(([copy]) => copy),
      copies,
      `${kind}: copies stored`
    );
    for (const [copy, declared, received] of stored)
      assert.ok(received > 0 && declared === received, `${kind}, ${copy}: ${declared}/${received}`);
  }
  console.log(`Video copies Worker passed in workerd${values.image ? " with the container" : ""}.`);
} finally {
  await harness?.close();
  app.server.close();
  converter.server.close();
  if (values.image) spawnSync("docker", ["rm", "--force", container]);
  await rm(sandbox, { recursive: true, force: true });
}
