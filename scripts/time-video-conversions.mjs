#!/usr/bin/env node
// How long the real video container takes for each copy a post needs, on the
// same processor share and memory as in production (standard-2: 1 vCPU, 6 GB).
// Needs Docker; everything stays on this computer.
//
//   docker build -t vm-video-copies-timing containers/video-copies
//   node scripts/time-video-conversions.mjs [--batch 10] [--seconds 30]
//
// It makes a moving, noisy phone-like video per post (harder to encode than most
// real ones), then sends each through the container one after the other, as the
// queue does: HD copy, light copy, cover. A computer's processor differs from
// Cloudflare's, so the times are for planning, not a promise.
//
// Before that it checks the results themselves, for an MP4 and for an iPhone's
// MOV (HEVC), both naming a place and a phone: every copy is a playable file of
// the right kind and length, and none names the place or the phone. "clean" is
// what every upload that needs no conversion goes through; when it fails, the
// website keeps the upload as it came, so nothing else would show it.
import { spawnSync } from "node:child_process";
import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { parseArgs } from "node:util";

const { values } = parseArgs({
  options: {
    batch: { type: "string", default: "1" },
    seconds: { type: "string", default: "30" },
    size: { type: "string", default: "1080x1920" },
    image: { type: "string", default: "vm-video-copies-timing" },
  },
});
const batch = Number(values.batch);
const seconds = Number(values.seconds);
if (!(batch >= 1) || !(seconds >= 1 && seconds <= 120) || !/^\d+x\d+$/.test(values.size))
  throw new Error("--batch at least 1, --seconds 1 to 120, --size like 1080x1920");

const name = `vm-video-timing-${process.pid}`;
const docker = (...args) => {
  const run = spawnSync("docker", args, { encoding: "utf8" });
  if (run.status !== 0) throw new Error(`docker ${args[0]}: ${run.stderr.trim()}`);
  return run.stdout.trim();
};
const folder = await mkdtemp(path.join(tmpdir(), "vm-video-timing-"));
try {
  docker(
    ...["run", "--detach", "--rm", "--name", name, "--cpus", "1", "--memory", "6g"],
    ...["--publish", "127.0.0.1::8080", values.image]
  );
  const address = `http://${docker("port", name, "8080").split("\n")[0]}`;
  for (let tries = 0; ; tries++) {
    if (
      await fetch(`${address}/health`).then(
        (r) => r.ok,
        () => false
      )
    )
      break;
    if (tries > 50) throw new Error("the container did not start");
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  docker(
    ...["exec", name, "ffmpeg", "-loglevel", "error", "-y", "-f", "lavfi", "-i"],
    `testsrc2=size=${values.size}:rate=30:duration=${seconds},noise=alls=12:allf=t`,
    ...["-f", "lavfi", "-i", `sine=frequency=440:duration=${seconds}`],
    ...["-c:v", "libx264", "-preset", "ultrafast", "-b:v", "10M", "-maxrate", "10M"],
    ...["-bufsize", "10M", "-pix_fmt", "yuv420p", "-c:a", "aac", "-shortest", "/tmp/source.mp4"]
  );
  docker("cp", `${name}:/tmp/source.mp4`, path.join(folder, "source.mp4"));
  const source = await readFile(path.join(folder, "source.mp4"));
  const mb = (bytes) => (bytes / 1e6).toFixed(1);
  console.log(`Source: ${seconds} s, ${values.size}, ${mb(source.length)} MB; ${batch} post(s)`);

  /** What ffprobe says of a file: its streams, length and every tag. */
  const probe = async (file, bytes) => {
    await writeFile(path.join(folder, file), bytes);
    docker("cp", path.join(folder, file), `${name}:/tmp/${file}`);
    const show = ["-show_entries", "format=duration:format_tags:stream=codec_name:stream_tags"];
    return JSON.parse(
      docker("exec", name, "ffprobe", "-v", "error", ...show, "-of", "json", `/tmp/${file}`)
    );
  };
  const PLACE = "-29.8587+031.0218/";
  const PHONE = "Test Phone 15";
  const codecs = (about) => about.streams.map((stream) => stream.codec_name);
  const named = (about) => [PLACE, PHONE].some((tag) => JSON.stringify(about).includes(tag));

  const convert = async (mode, body) => {
    let started = performance.now();
    // The container tidies up for a moment after each copy. Meanwhile it answers
    // 503 and may close the connection. The Worker asks again later; so does
    // this, for up to 5 seconds.
    const send = () =>
      fetch(`${address}/convert?mode=${mode}`, { method: "POST", body }).catch((error) => ({
        status: 503,
        arrayBuffer: async () => new ArrayBuffer(0),
        error,
      }));
    let response = await send();
    for (let tries = 0; response.status === 503 && tries < 25; tries++) {
      await response.arrayBuffer();
      await new Promise((resolve) => setTimeout(resolve, 200));
      started = performance.now();
      response = await send();
    }
    if (response.error) throw response.error;
    const copy = Buffer.from(await response.arrayBuffer());
    if (response.status !== 200) throw new Error(`${mode}: HTTP ${response.status}`);
    return { copy, took: (performance.now() - started) / 1000 };
  };
  for (const [kind, file, video] of [
    ["MP4", "tagged.mp4", ["-c:v", "copy"]],
    ["iPhone MOV", "tagged.mov", ["-c:v", "libx265", "-preset", "ultrafast", "-tag:v", "hvc1"]],
  ]) {
    docker(
      ...["exec", name, "ffmpeg", "-loglevel", "error", "-y", "-i", "/tmp/source.mp4", "-t", "3"],
      ...[...video, "-c:a", "copy", "-movflags", "use_metadata_tags"],
      ...["-metadata", `location=${PLACE}`, "-metadata", `model=${PHONE}`, `/tmp/${file}`]
    );
    docker("cp", `${name}:/tmp/${file}`, path.join(folder, file));
    const tagged = await readFile(path.join(folder, file));
    const before = await probe("before", tagged);
    assert.ok(named(before), `${kind}: the test file must name a place and a phone`);
    const made = { clean: codecs(before), hd: ["h264", "aac"], light: ["h264", "aac"] };
    for (const [mode, expected] of Object.entries(made)) {
      const after = await probe(`${mode}.mp4`, (await convert(mode, tagged)).copy);
      assert.deepEqual(codecs(after), expected, `${kind}, ${mode}: video and sound`);
      assert.ok(!named(after), `${kind}, ${mode}: still names the place or the phone`);
      const change = Math.abs(Number(after.format.duration) - Number(before.format.duration));
      assert.ok(change < 0.3, `${kind}, ${mode}: ${change} s longer or shorter`);
    }
    const cover = await probe("cover.jpg", (await convert("cover", tagged)).copy);
    assert.deepEqual(codecs(cover), ["mjpeg"], `${kind}: cover`);
    assert.ok(!named(cover), `${kind}: the cover still names the place or the phone`);
    console.log(`${kind}: clean, HD, light and cover are right, without place or phone`);
  }

  const began = performance.now();
  const posts = [];
  for (let post = 0; post < batch; post++) {
    const hd = await convert("hd", source);
    const light = await convert("light", hd.copy);
    const cover = await convert("cover", hd.copy);
    posts.push(hd.took + light.took + cover.took);
    console.log(
      `Post ${post + 1}: HD ${hd.took.toFixed(1)} s (${mb(hd.copy.length)} MB), ` +
        `light ${light.took.toFixed(1)} s (${mb(light.copy.length)} MB), cover ${cover.took.toFixed(1)} s`
    );
  }
  const total = (performance.now() - began) / 1000;
  const memory = docker("exec", name, "cat", "/sys/fs/cgroup/memory.peak");
  posts.sort((a, b) => a - b);
  console.log(
    `All ${batch}: ${total.toFixed(0)} s; a post ${(total / batch).toFixed(1)} s on average, ` +
      `slowest ${posts.at(-1).toFixed(1)} s; most memory used ${mb(Number(memory))} MB`
  );
} finally {
  spawnSync("docker", ["rm", "--force", name]);
  await rm(folder, { recursive: true, force: true });
}
