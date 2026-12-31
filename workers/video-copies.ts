// verifymzansi-video-copies (video plan, phase 3): every minute, asks the
// app for posted videos without copies and has a Cloudflare Container running
// FFmpeg (containers/video-copies/) make them:
// - a converted HD file of a video that broke the keep rule (or a MOV), which
//   replaces the original at the video's own address;
// - else a cleaned file: the kept upload's own streams, copied without the
//   phone's metadata (make, model, recording time, place), which replaces it
//   at the same address (best effort: a failed clean leaves the upload as it is);
// - with it, only when the app says a post using the video has no photo (the
//   phone could not show the video, so no cover frame was taken there), a
//   JPEG cover picture (one frame of the converted file);
// - a light copy (540p H.264/AAC) of every video, made from the file posts
//   play (the converted one when there is one).
// Each copy goes back to the app, which checks, stores and records it
// (src/app/api/internal/video-copies/route.ts). Uploads never wait for this.
// Each run first has the app move the videos of taken-down posts to the
// private bucket (and back once their hold is released).
//
// Cost guard: one video per run (every minute) on one container instance
// (wrangler.video-copies.toml: standard-2, 1 vCPU, 6 GiB memory); the
// database claim is the only lock (no video is claimed while another's claim
// is live, so a run that finds one working ends at once: a queue is worked
// through one video after another with at most a minute between them, and each
// video has a whole run's 15 minutes); the instance stops 2 minutes after its
// last job; a video is tried at most 3 times, 30 minutes then 2 hours apart;
// a video sent back to "try later" waits 5 minutes. "Try later" (Cloudflare
// could not start the container, or the container or the app answered with a
// server error) does not use a try, at most 12 times a video (the database's
// record_video_copies). Estimate: a 2-minute light copy takes a minute or two,
// a 2-minute 4K conversion up to 10 minutes; at the Containers rates (about
// $0.000036 a second for 1 vCPU, 6 GiB and 12 GB of disk) that is under
// $0.01 and about $0.02, and an instance busy all month (a backlog that never
// empties, one job at a time) would be about $95 before the included usage.
// The monthly budget below stops that: the copier counts the time its instance
// is up (each conversion plus the 2 minutes the instance stays up after it,
// time shared by two conversions counted once) in its own storage. The longest
// possible run is counted before the container starts and the part not used is
// given back at the end, so a run cut off, or an end that cannot be saved,
// leaves the count too high, never too low. Once a whole run no longer fits
// below about $20 no video is claimed until the next
// month (uploads are not affected; videos wait
// un-copied, and converted ones wait in review) and one
// `ALERT video copies budget reached` line is logged that month.
// Staff are emailed at 80% of the budget and when no new video starts any more
// (asked hourly).
// The queue is checked every 5 minutes: staff are emailed when videos wait too
// long, and a second heartbeat is sent only while the queue is healthy.
//
// This Worker holds only its own job credential (VIDEO_COPIES_SECRET), which
// the app accepts on the video copies routes only: no database or storage
// credentials, plus its two optional heartbeat URLs: HEARTBEAT_URL_VIDEO_COPIES
// (after each successful scheduled run: the job runs) and
// HEARTBEAT_URL_VIDEO_QUEUE (after a check that found the queue healthy: videos
// are really being made; it depends on neither the job's success nor our email). The container has no internet
// access; the Worker streams each file into it from the app.
import { runAuthorizedWorkerTrigger } from "./manual-trigger";
import { sendHeartbeat } from "./heartbeat";
import type { ScheduledWorker } from "./handler-types";

declare interface ContainerControl {
  readonly running: boolean;
  start(options?: { enableInternet: boolean }): void;
  getTcpPort(port: number): {
    fetch(input: string | Request, init?: RequestInit): Promise<Response>;
  };
  setInactivityTimeout(durationMs: number): Promise<void>;
}
declare interface CopierStorage {
  get<T>(key: string): Promise<T | undefined>;
  put<T>(key: string, value: T): Promise<void>;
}
declare interface CopierState {
  container?: ContainerControl;
  storage?: CopierStorage;
}
declare interface CopierStub {
  fetch(input: string | Request, init?: RequestInit): Promise<Response>;
}
declare interface CopierNamespace {
  getByName(name: string): CopierStub;
}
/** workerd's own stream, which carries its length. */
declare const FixedLengthStream: new (length: number) => TransformStream<Uint8Array, Uint8Array>;
type AppFetcher = { fetch(input: string, init?: RequestInit): Promise<Response> };

type Env = {
  APP: AppFetcher;
  APP_URL: string;
  VIDEO_COPIES_SECRET: string;
  VIDEO_COPIER: CopierNamespace;
  HEARTBEAT_URL_VIDEO_COPIES?: string;
  HEARTBEAT_URL_VIDEO_QUEUE?: string;
  /** The release commit (wrangler deploy --var); kept when a secret changes. */
  RELEASE?: string;
  /** The deployed version; its tag is the release commit too, until a secret changes. */
  VERSION?: { tag?: string };
};

/**
 * The container's program: the start of the SHA-256 of its Dockerfile and
 * server.mjs, which the container works out for itself and names in every
 * answer. src/__tests__/video-copies-worker.test.ts fails, and names the new
 * value, when either file changes. During a rollout the earlier image may still
 * answer: its copies are good, but they do not prove this release's image works.
 */
export const CONTAINER_REVISION = "c50fc9a9c634";

const PORT = 8080;
/** An instance stops this long after its last job (the container's sleepAfter). */
const IDLE_STOP_MS = 2 * 60_000;
const APP_PATH = "/api/internal/video-copies";
/** The owner's monthly budget for the container, in US dollars. */
const MONTHLY_BUDGET_USD = 20;
/** Containers rate while a standard-2 instance runs (1 vCPU, 6 GiB, 12 GB disk), before included usage. */
const CONTAINER_USD_PER_SECOND = 0.000036;
/** About 154 hours of running time a month. */
const BUDGET_SECONDS = Math.floor(MONTHLY_BUDGET_USD / CONTAINER_USD_PER_SECOND);

/** The most one conversion can keep the instance up: a run's 15 minutes, then the idle minutes. */
const RESERVE_MS = 15 * 60_000 + IDLE_STOP_MS;
/**
 * Room a new video needs: its run, and the reservation of its last copy, which
 * may start as that run ends. A video that was let in is never cut off half-way.
 */
const RESERVE_SECONDS_PER_VIDEO = (2 * RESERVE_MS) / 1000;

/**
 * This month's counted running time (UTC months), whether its alert was logged,
 * the moment up to which running time is already counted (`countedTo`,
 * milliseconds; absent in a count saved before it existed), and until when each
 * unfinished conversion has time set aside (`reserved`).
 */
type Usage = {
  month: string;
  seconds: number;
  alerted: boolean;
  countedTo?: number;
  reserved?: Record<string, number>;
};
const thisMonth = () => new Date().toISOString().slice(0, 7);
/** Avoid waking the VideoCopier DO on every idle tick while budget is confirmed open. */
const BUDGET_IDLE_CACHE_MS = 30 * 60_000;
let idleOpenBudget: { month: string; checkedAt: number } | null = null;

type Job = {
  objectId: string;
  claimToken: string;
  sizeBytes: number;
  convert: boolean;
};
/** 'busy' asks the database to try later without using a try. */
type Outcome = "done" | "busy" | "failed";

/** Cloudflare, the container or the app could not run the copy now: not the video's fault. */
class TryLater extends Error {
  override name = "TryLater";
}

/**
 * The one container instance (max_instances 1). The database claim is the
 * job's only lock; the container itself refuses a second conversion (503).
 * A container that does not start answers 503 here, so the job tries later.
 */
export class VideoCopier {
  constructor(private readonly state: CopierState) {}

  private async ready(): Promise<ContainerControl> {
    const container = this.state.container;
    if (!container) throw new Error("No container");
    if (!container.running) container.start({ enableInternet: false });
    await container.setInactivityTimeout(IDLE_STOP_MS);
    for (let attempt = 0; attempt < 60; attempt++) {
      try {
        const health = await container.getTcpPort(PORT).fetch("http://container/health");
        if (health.ok) return container;
      } catch {
        // Still starting.
      }
      await new Promise((resolve) => setTimeout(resolve, 1000));
    }
    throw new Error("Container did not start");
  }

  /** This month's usage. Time already counted past midnight also opens the new month's count. */
  private async usage(storage: CopierStorage): Promise<Usage> {
    const month = thisMonth();
    const saved = await storage.get<Usage>("usage");
    if (saved?.month === month) return { ...saved };
    const past = Math.max(0, (saved?.countedTo ?? 0) - Date.parse(`${month}-01T00:00:00Z`));
    return { ...saved, month, seconds: past / 1000, alerted: false };
  }

  /** Counts running time up to `until`: more than was counted, or less when some was not used. */
  private countTo(usage: Usage, startedAt: number, until: number) {
    const counted = usage.countedTo ?? 0;
    const from = until < counted ? counted : Math.max(startedAt, counted);
    usage.seconds = Math.max(0, usage.seconds + (until - from) / 1000);
    usage.countedTo = until;
  }

  /**
   * Counts the longest this conversion can keep the instance up, before it
   * starts. Time an earlier call already counted is left out. Throws, so that
   * nothing starts, when it does not fit this month's budget or cannot be saved.
   */
  private async reserve(id: string, startedAt: number): Promise<void> {
    const storage = this.state.storage;
    if (!storage) throw new Error("No storage to count running time in");
    const usage = await this.usage(storage);
    const until = startedAt + RESERVE_MS;
    this.countTo(usage, startedAt, Math.max(until, usage.countedTo ?? 0));
    if (usage.seconds > BUDGET_SECONDS) throw new Error("Monthly budget used up");
    // Reservations that ended without an answer stay counted; only their entry goes.
    const live = Object.entries(usage.reserved ?? {}).filter(([, end]) => end > startedAt);
    usage.reserved = { ...Object.fromEntries(live), [id]: until };
    await storage.put("usage", usage);
  }

  /**
   * Gives back what a finished conversion did not use: the instance stops 2
   * minutes from now, or when another unfinished conversion's reservation ends.
   */
  private async settle(id: string, startedAt: number): Promise<void> {
    const storage = this.state.storage;
    if (!storage) return;
    const usage = await this.usage(storage);
    if (!usage.reserved?.[id]) return;
    const { [id]: _finished, ...others } = usage.reserved;
    this.countTo(usage, startedAt, Math.max(Date.now() + IDLE_STOP_MS, ...Object.values(others)));
    usage.reserved = others;
    await storage.put("usage", usage);
  }

  /**
   * GET /budget: whether a whole new video still fits this month's budget
   * (`open`), and the time counted (`seconds`). While a conversion runs, its
   * whole reservation is counted: `usedSeconds` leaves out the part still ahead,
   * and `stopped` stays false, because the budget may open again when it ends.
   * The first `stopped` of a month logs the alert. Never starts the container.
   */
  private async budget(storage: CopierStorage): Promise<Response> {
    const usage = await this.usage(storage);
    const open = usage.seconds + RESERVE_SECONDS_PER_VIDEO <= BUDGET_SECONDS;
    const now = Date.now();
    const running = Object.values(usage.reserved ?? {}).some((end) => end > now);
    const ahead = running ? Math.max(0, (usage.countedTo ?? 0) - now) / 1000 : 0;
    const usedSeconds = Math.max(0, usage.seconds - ahead);
    const stopped = !open && !running;
    if (stopped && !usage.alerted) {
      console.error("ALERT video copies budget reached", {
        alert: "video_copies_budget",
        month: usage.month,
        seconds: Math.round(usage.seconds),
        estimatedUsd: Math.round(usage.seconds * CONTAINER_USD_PER_SECOND * 100) / 100,
        budgetUsd: MONTHLY_BUDGET_USD,
      });
      usage.alerted = true;
      await storage.put("usage", usage);
    }
    return Response.json({ open, seconds: usage.seconds, usedSeconds, stopped });
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const storage = this.state.storage;
    if (storage && url.pathname === "/budget") return this.budget(storage);
    if (url.pathname !== "/convert" || request.method !== "POST")
      return new Response("Not found", { status: 404 });
    const startedAt = Date.now();
    const id = crypto.randomUUID();
    try {
      await this.reserve(id, startedAt);
      const container = await this.ready();
      return await container.getTcpPort(PORT).fetch(`http://container/convert${url.search}`, {
        method: "POST",
        headers: { "Content-Length": request.headers.get("Content-Length") ?? "" },
        body: request.body,
      });
    } catch (error) {
      return new Response(`Container unavailable: ${String(error)}`, { status: 503 });
    } finally {
      try {
        await this.settle(id, startedAt);
      } catch (error) {
        // The whole reservation stays counted.
        console.error("Video copies usage not settled", { error: String(error) });
      }
    }
  }
}

function appRequest(env: Env, path: string, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${env.VIDEO_COPIES_SECRET}`);
  const release = env.RELEASE || env.VERSION?.tag;
  if (release) headers.set("X-Video-Worker-Version", release);
  return env.APP.fetch(new URL(path, env.APP_URL).href, { ...init, headers, redirect: "manual" });
}

/** A server error (5xx) of the container or the app: try later. */
async function unlessServerError(response: Response, who: string) {
  if (response.status < 500) return response;
  await response.body?.cancel();
  throw new TryLater(`${who} answered HTTP ${response.status}`);
}

/**
 * Has the container make one copy from the video's `source` file and sends it
 * to the app. Returns the stored copy's size, or null when there is nothing
 * worth storing (a light copy no smaller than its source, or one the app's
 * checks refuse).
 */
async function makeCopy(
  env: Env,
  copier: CopierStub,
  job: Job,
  copy: "light" | "hd" | "cover",
  source: "original" | "played",
  /** Gets the program version of each container answer. */
  revisions: Set<string | null>,
  /** The container's mode: the copy's own, or 'clean' for a file stored as 'hd'. */
  mode: "light" | "hd" | "cover" | "clean" = copy
): Promise<number | null> {
  const where = new URLSearchParams({ object: job.objectId, source });
  const input = await unlessServerError(
    await appRequest(env, `${APP_PATH}?${where}`, {
      headers: { "X-Video-Claim-Token": job.claimToken },
    }),
    "App"
  );
  // The app also names the size in its own header (a streamed answer may lose Content-Length).
  const size = Number(input.headers.get("X-Video-Size") ?? "0");
  if (!input.ok || !input.body || !(size > 0)) {
    await input.body?.cancel();
    throw new Error(`Source unavailable (HTTP ${input.status})`);
  }
  const answer = await copier.fetch(`http://copier/convert?mode=${mode}&original=${size}`, {
    method: "POST",
    headers: { "Content-Length": String(size) },
    // The website's answer is streamed: workerd then drops the header above and
    // the container, which must know the size, refuses the video. This stream
    // carries its size. scripts/check-video-copies-runtime.mjs checks it.
    body: input.body.pipeThrough(new FixedLengthStream(size)),
  });
  // A refusal names its program too; an error of Cloudflare's own names none.
  const revision = answer.headers.get("X-Container-Revision");
  if (answer.ok || revision) revisions.add(revision);
  const made = await unlessServerError(answer, "Container");
  // 204: the light copy would not be smaller than its source.
  if (made.status === 204) return null;
  if (!made.ok || !made.body) throw new Error(`Container answered HTTP ${made.status}`);
  const length = Number(made.headers.get("Content-Length") ?? "0");
  const query = new URLSearchParams({
    object: job.objectId,
    copy,
    original: String(size),
  });
  const stored = await unlessServerError(
    await appRequest(env, `${APP_PATH}?${query}`, {
      method: "PUT",
      headers: {
        "Content-Type": copy === "cover" ? "image/jpeg" : "video/mp4",
        "Content-Length": String(length),
        "X-Video-Claim-Token": job.claimToken,
      },
      body: made.body,
    }),
    "App"
  );
  await stored.body?.cancel();
  // Refused by the app's checks: never stored. A light copy is then left out;
  // a converted file is required, so the attempt fails.
  if (stored.status === 422 && copy === "light") return null;
  if (!stored.ok) throw new Error(`App store answered HTTP ${stored.status}`);
  return length;
}

/** Whether a post using the video still needs a server-made cover picture. */
async function coverNeeded(env: Env, job: Job): Promise<boolean> {
  const answer = await unlessServerError(
    await appRequest(env, APP_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "cover",
        objectId: job.objectId,
        claimToken: job.claimToken,
      }),
    }),
    "App"
  );
  if (!answer.ok) {
    await answer.body?.cancel();
    throw new Error(`App cover check answered HTTP ${answer.status}`);
  }
  const { needed } = (await answer.json()) as { needed?: unknown };
  if (typeof needed !== "boolean") throw new Error("App cover check answered no decision");
  return needed;
}

/**
 * The HD conversion first (when the upload broke the keep rule; else the
 * clean), then the light copy, made from the file posts play (the converted
 * or cleaned one, which replaced the original). The claim is always ended,
 * whatever happened: done, busy (try later: the attempt is given back) or
 * failed (the video is tried again on a later run, at most 3 times; a later
 * attempt replaces what this one stored, and media clean-up deletes it with
 * the video). `hd` tells the app this was a conversion, whose private
 * original goes once it is recorded. A video removed meanwhile always loses
 * the file at its own address too.
 * The app logs the alert when a video gives up.
 */
async function copyVideo(env: Env, copier: CopierStub, job: Job) {
  let outcome: Outcome = "failed";
  let light = false;
  const revisions = new Set<string | null>();
  try {
    if (!job.convert) {
      // A kept upload is stored as the phone made it. Its cleaned copy (same
      // streams, no metadata) replaces it; a clean the container or the app
      // refuses leaves the upload as it is and the light copy is still made.
      try {
        await makeCopy(env, copier, job, "hd", "played", revisions, "clean");
      } catch (error) {
        if (error instanceof TryLater) throw error;
        console.error("Video clean failed; the upload stays as it is", { error: String(error) });
      }
    }
    if (job.convert) {
      await makeCopy(env, copier, job, "hd", "original", revisions);
      // The cover picture of a post sent with only this video (the phone
      // could not show it): one frame of the converted file, made only when
      // a post using the video still has no photo. Then a refused or failed
      // cover fails the attempt, like the conversion; otherwise none is made.
      if (await coverNeeded(env, job))
        await makeCopy(env, copier, job, "cover", "played", revisions);
    }
    light = (await makeCopy(env, copier, job, "light", "played", revisions)) !== null;
    outcome = "done";
  } catch (error) {
    if (error instanceof TryLater) outcome = "busy";
    console.error("Video copy failed", { error: String(error), outcome });
  }
  // Always reached: the catch above takes every error of the copies.
  const container =
    revisions.size === 0
      ? "none"
      : revisions.size === 1 && revisions.has(CONTAINER_REVISION)
        ? "current"
        : "other";
  const finished = await appRequest(env, APP_PATH, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-Video-Container": container,
    },
    body: JSON.stringify({
      action: "finish",
      objectId: job.objectId,
      claimToken: job.claimToken,
      light,
      // Only conversion jobs hold a private original that must be cleaned up on finish.
      hd: job.convert,
      outcome,
    }),
  });
  await finished.body?.cancel();
  if (!finished.ok) throw new Error(`App finish answered HTTP ${finished.status}`);
}

/**
 * Every 5 minutes, before anything else: the app checks how many posted videos
 * wait too long for copies (held ones 15 minutes, others an hour) or gave up,
 * and alerts staff when any do. True when it answered that the queue is healthy.
 */
async function checkHealth(env: Env, scheduledTime: number): Promise<boolean> {
  if (new Date(scheduledTime).getUTCMinutes() % 5 !== 0) return false;
  try {
    const answered = await appRequest(env, APP_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "health" }),
    });
    if (!answered.ok) {
      await answered.body?.cancel();
      console.error("ALERT video copies health check refused", { status: answered.status });
      return false;
    }
    const { health } = (await answered.json()) as { health?: { healthy?: unknown } | null };
    return health?.healthy === true;
  } catch (error) {
    console.error("ALERT video copies health check failed", { error: String(error) });
    return false;
  }
}

/**
 * Once an hour: has the app warn staff once 80% of the month's container time
 * is used. A failure is only logged: the budget itself holds without it.
 */
async function reportBudget(env: Env, copier: CopierStub, scheduledTime: number) {
  if (new Date(scheduledTime).getUTCMinutes() !== 0) return;
  try {
    const answer = await copier.fetch("http://copier/budget");
    if (!answer.ok) throw new Error(`Copier budget answered HTTP ${answer.status}`);
    const { usedSeconds, stopped } = (await answer.json()) as {
      usedSeconds: number;
      stopped: boolean;
    };
    if (!stopped && usedSeconds < 0.8 * BUDGET_SECONDS) return;
    const told = await appRequest(env, APP_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "budget",
        usedSeconds,
        budgetSeconds: BUDGET_SECONDS,
        // The copier's own decision: the app must not guess it from the numbers.
        stopped,
      }),
    });
    await told.body?.cancel();
    if (!told.ok) console.error("Video budget report refused", { status: told.status });
  } catch (error) {
    console.error("Video budget report failed", { error: String(error) });
  }
}

/**
 * Every run, before the claim: the app moves the videos of taken-down posts
 * to the private bucket, and back once their hold is released. A failure is
 * only logged: the copies still run, and the next run moves them.
 */
async function moveWithheld(env: Env) {
  try {
    const answered = await appRequest(env, APP_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "moves" }),
    });
    await answered.body?.cancel();
    if (!answered.ok) console.error("Withheld video moves refused", { status: answered.status });
  } catch (error) {
    console.error("Withheld video moves failed", { error: String(error) });
  }
}

/** Whether this month's container time is inside the budget (the copier logs the alert). */
async function budgetOpen(copier: CopierStub): Promise<boolean> {
  const answer = await copier.fetch("http://copier/budget");
  if (!answer.ok) {
    await answer.body?.cancel();
    throw new Error(`Copier budget answered HTTP ${answer.status}`);
  }
  return ((await answer.json()) as { open?: unknown }).open === true;
}

/**
 * One video per run, so a run stays inside its time limit. The database
 * answers no job while another video's claim is live: it is the only lock.
 * No video is claimed once this month's budget is used up.
 */
async function run(env: Env, scheduledTime: number, manual: boolean) {
  // Sent at once: the copy that follows may take the whole run.
  if ((await checkHealth(env, scheduledTime)) && !manual)
    await sendHeartbeat("video-queue", env.HEARTBEAT_URL_VIDEO_QUEUE);
  await moveWithheld(env);
  const copier = env.VIDEO_COPIER.getByName("copier-0");
  await reportBudget(env, copier, scheduledTime);
  const month = thisMonth();
  const skippedPreBudgetCheck =
    idleOpenBudget !== null &&
    idleOpenBudget.month === month &&
    scheduledTime > idleOpenBudget.checkedAt &&
    scheduledTime - idleOpenBudget.checkedAt < BUDGET_IDLE_CACHE_MS;
  if (!skippedPreBudgetCheck) {
    if (!(await budgetOpen(copier))) {
      idleOpenBudget = null;
      return;
    }
    idleOpenBudget = { month, checkedAt: scheduledTime };
  }
  const claimed = await appRequest(env, APP_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "claim", limit: 1 }),
  });
  if (!claimed.ok) {
    await claimed.body?.cancel();
    throw new Error(`App claim answered HTTP ${claimed.status}`);
  }
  const { jobs } = (await claimed.json()) as { jobs: Job[] };
  if (!jobs[0]) return;
  idleOpenBudget = null;
  if (skippedPreBudgetCheck && !(await budgetOpen(copier))) {
    const released = await appRequest(env, APP_PATH, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        action: "finish",
        objectId: jobs[0].objectId,
        claimToken: jobs[0].claimToken,
        light: false,
        hd: false,
        outcome: "busy",
      }),
    });
    await released.body?.cancel();
    if (!released.ok) throw new Error(`App release answered HTTP ${released.status}`);
    return;
  }
  await copyVideo(env, copier, jobs[0]);
}

const worker: ScheduledWorker<Env> = {
  async scheduled(event, env) {
    // Throws when the app cannot claim or finish, so Cloudflare marks the run
    // failed and no heartbeat is sent. Manual runs do not count as the
    // schedule firing.
    await run(env, event.scheduledTime, event.cron === "manual");
    if (event.cron !== "manual")
      await sendHeartbeat("video-copies", env.HEARTBEAT_URL_VIDEO_COPIES);
  },
  async fetch(request, env, ctx) {
    if (request.method === "POST")
      return runAuthorizedWorkerTrigger(request, env.VIDEO_COPIES_SECRET, () =>
        this.scheduled!({ cron: "manual", scheduledTime: Date.now() }, env, ctx)
      );
    return new Response(
      JSON.stringify({ worker: "verifymzansi-video-copies", status: "healthy" }),
      { headers: { "Content-Type": "application/json" } }
    );
  },
};

export default worker;
