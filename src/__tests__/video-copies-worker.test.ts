/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { CONTAINER_REVISION, VideoCopier } from "../../workers/video-copies";
import { REVISION } from "../../containers/video-copies/server.mjs";

const objectId = "0f8fad5b-d9cb-469f-a165-70867728950e";
const claimUuid = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
/** Not a minute of the hour's first run, so no health check is sent. */
const scheduledTime = Date.UTC(2026, 11, 2, 10, 31);

/** The lengths given to workerd's stream, which Node lacks. */
const lengths: number[] = [];
class SizedStream extends TransformStream<Uint8Array, Uint8Array> {
  constructor(length: number) {
    super();
    lengths.push(length);
  }
}

type Answer = (init: RequestInit) => Response;
let jobs: unknown[];
let storeAnswer: Answer;
let containerAnswer: (mode: string) => Response;
let movesAnswer: () => Response;
let coverAnswer: () => Response;
let finishAnswer: () => Response;
let healthAnswer: () => Response;
const app = vi.fn(async (url: string, init: RequestInit = {}) => {
  const method = init.method ?? "GET";
  if (method === "POST") {
    const body = JSON.parse(String(init.body)) as { action: string };
    if (body.action === "claim") return Response.json({ jobs });
    if (body.action === "moves") return movesAnswer();
    if (body.action === "cover") return coverAnswer();
    if (body.action === "finish") return finishAnswer();
    if (body.action === "health") return healthAnswer();
    return Response.json({ result: "recorded" });
  }
  if (method === "PUT") return storeAnswer(init);
  return new Response("video-bytes", { headers: { "X-Video-Size": "11" } });
});
let budgetAnswer: () => Response;
const copier = {
  fetch: vi.fn(async (url: string, _init?: RequestInit) => {
    const { pathname, searchParams } = new URL(url);
    if (pathname === "/budget") return budgetAnswer();
    return containerAnswer(searchParams.get("mode")!);
  }),
};
const env = {
  APP: { fetch: app },
  APP_URL: "https://verifymzansi.com",
  VIDEO_COPIES_SECRET: "x".repeat(40),
  VIDEO_COPIER: { getByName: vi.fn(() => copier) },
};

const mp4 = () => new Response("copy", { headers: { "Content-Length": "4" } });
const job = (convert: boolean) => ({ objectId, claimToken: claimUuid, sizeBytes: 11, convert });
/** The body of the finish call that ended the claim. */
function finished() {
  const call = app.mock.calls.find(([, init]) => String(init?.body).includes('"finish"'));
  return JSON.parse(String(call?.[1]?.body));
}
/** How many copies were sent to the app so far. */
const stores = () => app.mock.calls.filter(([, init]) => init?.method === "PUT").length;
const run = () => worker.scheduled!({ cron: "* * * * *", scheduledTime }, env, {} as never);

beforeEach(() => {
  vi.clearAllMocks();
  lengths.length = 0;
  vi.stubGlobal("FixedLengthStream", SizedStream);
  vi.spyOn(console, "error").mockImplementation(() => {});
  jobs = [job(false)];
  healthAnswer = () => Response.json({ health: { healthy: true } });
  storeAnswer = () => Response.json({ stored: true });
  containerAnswer = () => mp4();
  movesAnswer = () => Response.json({ moved: 0 });
  coverAnswer = () => Response.json({ needed: false });
  finishAnswer = () => Response.json({ result: "recorded" });
  budgetAnswer = () => Response.json({ open: true, seconds: 0, usedSeconds: 0, stopped: false });
});
/** The copier calls that ran the container. */
const conversions = () =>
  copier.fetch.mock.calls.filter(([url]) => new URL(url).pathname === "/convert");
/** The modes the container was asked for, in order. */
const modes = () => conversions().map(([url]) => new URL(url).searchParams.get("mode"));
/** The actions of the app's POST calls, in order. */
const actions = () =>
  app.mock.calls
    .filter(([, init]) => init?.method === "POST")
    .map(([, init]) => (JSON.parse(String(init?.body)) as { action: string }).action);

describe("video copies Worker", () => {
  it("claims through the app only (no separate reservation); no job, no container", async () => {
    jobs = [];
    await run();
    expect(actions()).toEqual(["moves", "claim"]);
    expect(conversions()).toEqual([]);
  });

  it("moves taken-down videos before the claim; a failed move still lets the copies run", async () => {
    movesAnswer = () => Response.json({ error: "failed" }, { status: 503 });
    await run();
    expect(actions()).toEqual(["moves", "claim", "finish"]);
    expect(finished()).toMatchObject({ outcome: "done" });
  });

  it("sends every video to the container with its exact size", async () => {
    await run();
    expect(lengths).toEqual([11, 11]);
  });

  it("records a finished light copy without claiming a private original delete", async () => {
    await run();
    expect(finished()).toMatchObject({ outcome: "done", light: true, hd: false });
  });

  it("replaces a kept upload with its cleaned copy (no metadata) before the light copy", async () => {
    await run();
    expect(modes()).toEqual(["clean", "light"]);
    const reads = app.mock.calls.filter(([, init]) => (init?.method ?? "GET") === "GET");
    expect(reads.map(([url]) => new URL(url).searchParams.get("source"))).toEqual([
      "played",
      "played",
    ]);
    for (const [url, init] of reads) {
      expect(new URL(url).searchParams.has("token")).toBe(false);
      expect(new Headers(init?.headers).get("X-Video-Claim-Token")).toBe(claimUuid);
    }
    const puts = app.mock.calls.filter(([, init]) => init?.method === "PUT");
    expect(puts.map(([url]) => new URL(url).searchParams.get("copy"))).toEqual(["hd", "light"]);
    for (const [url, init] of puts) {
      expect(new URL(url).searchParams.has("token")).toBe(false);
      expect(new Headers(init?.headers).get("X-Video-Claim-Token")).toBe(claimUuid);
    }
  });

  it.each([
    ["the container refuses the clean (422)", "container"],
    ["the app refuses the cleaned file (422)", "app"],
  ])("still makes the light copy when %s", async (_, who) => {
    if (who === "container")
      containerAnswer = (mode) =>
        mode === "clean" ? new Response("Conversion failed", { status: 422 }) : mp4();
    else
      storeAnswer = () =>
        stores() === 1
          ? Response.json({ stored: false, problem: "not_mp4" }, { status: 422 })
          : Response.json({ stored: true });
    await run();
    expect(modes()).toEqual(["clean", "light"]);
    expect(console.error).toHaveBeenCalledWith(
      "Video clean failed; the upload stays as it is",
      expect.anything()
    );
    expect(finished()).toMatchObject({ outcome: "done", light: true, hd: false });
  });

  it("tries later when the clean cannot run now", async () => {
    containerAnswer = (mode) => (mode === "clean" ? new Response("Busy", { status: 503 }) : mp4());
    await run();
    expect(modes()).toEqual(["clean"]);
    expect(finished()).toMatchObject({ outcome: "busy", light: false });
  });

  it("does not clean a video that is converted", async () => {
    jobs = [job(true)];
    await run();
    expect(modes()).not.toContain("clean");
  });

  it.each([
    [
      "the container did not start (503)",
      () => new Response("Container unavailable", { status: 503 }),
    ],
    ["the container failed (500)", () => new Response("Failed", { status: 500 })],
  ])("tries later without using a try when %s", async (_, answer) => {
    containerAnswer = answer;
    await run();
    expect(finished()).toMatchObject({ outcome: "busy", light: false });
  });

  it("tries later when the app could not store the copy (5xx)", async () => {
    storeAnswer = () => Response.json({ error: "Video copy could not be stored" }, { status: 503 });
    await run();
    expect(finished().outcome).toBe("busy");
  });

  it("uses a try when FFmpeg refuses the video (422)", async () => {
    containerAnswer = () => new Response("Conversion failed", { status: 422 });
    await run();
    expect(finished().outcome).toBe("failed");
  });

  it("names a conversion job even when a later step failed, so a removed video loses the converted file", async () => {
    jobs = [job(true)];
    containerAnswer = (mode) =>
      mode === "hd" ? mp4() : new Response("Conversion failed", { status: 422 });
    await run();
    expect(finished()).toMatchObject({ outcome: "failed", light: false, hd: true });
  });

  it("makes a cover only when a post still needs one", async () => {
    jobs = [job(true)];
    await run();
    expect(actions()).toEqual(["moves", "claim", "cover", "finish"]);
    expect(modes()).toEqual(["hd", "light"]);
    expect(finished()).toMatchObject({ outcome: "done", light: true, hd: true });

    vi.clearAllMocks();
    coverAnswer = () => Response.json({ needed: true });
    await run();
    expect(modes()).toEqual(["hd", "cover", "light"]);
    expect(finished().outcome).toBe("done");
  });

  it("a refused cover fails the attempt only when one is needed", async () => {
    jobs = [job(true)];
    containerAnswer = (mode) =>
      mode === "cover" ? new Response("No frame", { status: 422 }) : mp4();
    await run();
    expect(finished().outcome).toBe("done");

    vi.clearAllMocks();
    coverAnswer = () => Response.json({ needed: true });
    await run();
    expect(finished()).toMatchObject({ outcome: "failed", hd: true });
  });

  it("does not ask about a cover for a video that is not converted", async () => {
    await run();
    expect(actions()).not.toContain("cover");
  });
});

describe("video copies health check", () => {
  it("asks every 5 minutes", async () => {
    jobs = [];
    const hour = Date.UTC(2026, 11, 2, 14, 0);
    for (const minutes of [0, 1, 4, 5, 6, 10, 55, 59])
      await worker.scheduled!(
        { cron: "* * * * *", scheduledTime: hour + minutes * 60_000 },
        env,
        {} as never
      );
    expect(actions().filter((action) => action === "health")).toHaveLength(4);
  });
});

describe("video copies version", () => {
  const versioned = { ...env, VERSION: { tag: "a".repeat(40) } };
  const at = (minute: number, target: typeof env = versioned) =>
    worker.scheduled!(
      { cron: "* * * * *", scheduledTime: Date.UTC(2026, 11, 2, 10, minute) },
      target,
      {} as never
    );
  const headersOf = (action: string) =>
    new Headers(
      app.mock.calls.find(([, init]) => String(init?.body).includes(`"${action}"`))?.[1]?.headers
    );
  const from = (revision?: string) => () =>
    new Response("copy", {
      headers: { "Content-Length": "4", ...(revision ? { "X-Container-Revision": revision } : {}) },
    });

  it("knows the container's program (changed it? put the new value in CONTAINER_REVISION)", () => {
    expect(CONTAINER_REVISION).toBe(REVISION);
  });

  it("names its release in the queue check and the finish, never as a new field", async () => {
    containerAnswer = from(REVISION);
    await at(35);
    for (const action of ["health", "finish"])
      expect(headersOf(action).get("X-Video-Worker-Version"), action).toBe("a".repeat(40));
    expect(headersOf("finish").get("X-Video-Container")).toBe("current");
    // A secret changed by hand makes a version without a tag; the variable stays.
    app.mockClear();
    await at(35, { ...env, RELEASE: "b".repeat(40), VERSION: { tag: "" } } as never);
    expect(headersOf("health").get("X-Video-Worker-Version")).toBe("b".repeat(40));
    // An earlier website refuses a call with a field it does not know.
    expect(Object.keys(finished()).sort()).toEqual(
      ["action", "claimToken", "hd", "light", "objectId", "outcome"].sort()
    );
  });

  it.each([
    ["an earlier image", from("0123456789ab"), "other"],
    ["an image that names no version", from(), "other"],
    ["an image that never answered", () => new Response("", { status: 503 }), "none"],
  ])("does not vouch for %s", async (_case, answer, says) => {
    containerAnswer = answer;
    await at(36);
    expect(headersOf("finish").get("X-Video-Container")).toBe(says);
  });

  it("names nothing when it was deployed without a version", async () => {
    await at(35, env);
    expect(headersOf("health").has("X-Video-Worker-Version")).toBe(false);
  });
});

describe("video copies heartbeat", () => {
  const heartbeatUrl = "https://heartbeat.example.invalid/ping/synthetic-heartbeat-token";
  const runWith = (cron: string) =>
    worker.scheduled!(
      { cron, scheduledTime },
      { ...env, HEARTBEAT_URL_VIDEO_COPIES: heartbeatUrl },
      {} as never
    );
  afterEach(() => vi.unstubAllGlobals());

  it("pings its heartbeat after a successful scheduled run, without credentials", async () => {
    const ping = vi.fn().mockResolvedValue(new Response("OK"));
    vi.stubGlobal("fetch", ping);
    await run();
    expect(ping).not.toHaveBeenCalled();
    await runWith("* * * * *");
    expect(ping).toHaveBeenCalledExactlyOnceWith(
      heartbeatUrl,
      expect.objectContaining({ method: "GET", redirect: "manual" })
    );
    const init = ping.mock.calls[0]![1] as RequestInit;
    expect(init.headers).toBeUndefined();
    expect(app.mock.invocationCallOrder.at(-1)).toBeLessThan(ping.mock.invocationCallOrder[0]!);
  });

  it("sends no heartbeat when the run fails", async () => {
    const ping = vi.fn().mockResolvedValue(new Response("OK"));
    vi.stubGlobal("fetch", ping);
    app.mockImplementationOnce(async () => movesAnswer());
    app.mockImplementationOnce(async () => new Response("", { status: 503 }));
    await expect(runWith("* * * * *")).rejects.toThrow("App claim answered HTTP 503");
    expect(ping).not.toHaveBeenCalled();
  });

  it("sends no heartbeat when the app cannot finish the claim", async () => {
    const ping = vi.fn().mockResolvedValue(new Response("OK"));
    vi.stubGlobal("fetch", ping);
    finishAnswer = () => new Response("", { status: 503 });
    await expect(runWith("* * * * *")).rejects.toThrow("App finish answered HTTP 503");
    expect(ping).not.toHaveBeenCalled();
  });

  // The heartbeat proves only that the schedule fires and the app answers the
  // claim and finish (docs/RUNBOOK.md): a copy that is busy or failed still pings.
  it.each([
    ["busy", () => new Response("Container unavailable", { status: 503 })],
    ["failed", () => new Response("Conversion failed", { status: 422 })],
  ])("still pings after a %s copy", async (outcome, answer) => {
    const ping = vi.fn().mockResolvedValue(new Response("OK"));
    vi.stubGlobal("fetch", ping);
    containerAnswer = answer;
    await runWith("* * * * *");
    expect(finished().outcome).toBe(outcome);
    expect(ping).toHaveBeenCalledOnce();
  });

  it("sends no heartbeat for a manual run", async () => {
    const ping = vi.fn().mockResolvedValue(new Response("OK"));
    vi.stubGlobal("fetch", ping);
    await runWith("manual");
    expect(finished().outcome).toBe("done");
    expect(ping).not.toHaveBeenCalled();
  });

  it("sends no heartbeat for an authenticated manual trigger", async () => {
    const ping = vi.fn().mockResolvedValue(new Response("OK"));
    vi.stubGlobal("fetch", ping);
    const answer = await worker.fetch!(
      new Request("https://video-copies.invalid/", {
        method: "POST",
        headers: { Authorization: `Bearer ${env.VIDEO_COPIES_SECRET}` },
      }),
      { ...env, HEARTBEAT_URL_VIDEO_COPIES: heartbeatUrl },
      {} as never
    );
    expect(answer.status).toBe(200);
    expect(finished().outcome).toBe("done");
    expect(ping).not.toHaveBeenCalled();
  });

  it("a broken heartbeat never fails the run or logs its URL", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.stubGlobal(
      "fetch",
      vi.fn(() => Promise.reject(new TypeError(`fetch failed for ${heartbeatUrl}`)))
    );
    await expect(runWith("* * * * *")).resolves.toBeUndefined();
    const logged = JSON.stringify([warn.mock.calls, vi.mocked(console.error).mock.calls]);
    expect(warn).toHaveBeenCalled();
    expect(logged).not.toContain("synthetic-heartbeat-token");
    expect(logged).not.toContain("heartbeat.example.invalid");
    warn.mockRestore();
  });
});

describe("video queue heartbeat", () => {
  const queueUrl = "https://heartbeat.example.invalid/ping/queue";
  const runUrl = "https://heartbeat.example.invalid/ping/run";
  const at = (minute: number, cron = "* * * * *") =>
    worker.scheduled!(
      { cron, scheduledTime: Date.UTC(2026, 11, 2, 10, minute) },
      { ...env, HEARTBEAT_URL_VIDEO_COPIES: runUrl, HEARTBEAT_URL_VIDEO_QUEUE: queueUrl },
      {} as never
    );
  const pings = () => vi.mocked(fetch).mock.calls.map(([url]) => String(url));
  beforeEach(() => vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response("OK"))));
  afterEach(() => vi.unstubAllGlobals());

  it("is sent only after a check that found the queue healthy", async () => {
    jobs = [];
    await at(35);
    expect(pings()).toEqual([queueUrl, runUrl]);
    vi.mocked(fetch).mockClear();
    await at(36); // no check in this minute
    await at(35, "manual");
    expect(pings()).toEqual([runUrl]);
  });

  // The case the run heartbeat hides: every run succeeds while no video is made.
  it.each([
    ["videos are late", () => Response.json({ health: { healthy: false } })],
    ["the queue cannot be read", () => Response.json({ health: null })],
    ["the check is refused", () => new Response("", { status: 503 })],
  ])("stays silent when %s, while the run still reports itself", async (_case, answer) => {
    healthAnswer = answer;
    containerAnswer = () => new Response("Conversion failed", { status: 422 });
    await at(35);
    expect(finished().outcome).toBe("failed");
    expect(pings()).toEqual([runUrl]);
  });
});

describe("video budget report", () => {
  const at = (minute: number) =>
    worker.scheduled!(
      { cron: "* * * * *", scheduledTime: Date.UTC(2026, 11, 2, 11, minute) },
      env,
      {} as never
    );
  const reported = () =>
    app.mock.calls
      .map(([, init]) => JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>)
      .filter((body) => body.action === "budget");
  beforeEach(() => void (jobs = []));

  it("tells the app once an hour from 80% of the month's budget", async () => {
    const used = (usedSeconds: number, stopped = false) =>
      Response.json({ open: !stopped, seconds: usedSeconds, usedSeconds, stopped });
    budgetAnswer = () => used(400_000);
    await at(0);
    expect(reported()).toEqual([]);
    budgetAnswer = () => used(450_000);
    await at(0);
    await at(5);
    expect(reported()).toEqual([
      { action: "budget", usedSeconds: 450_000, budgetSeconds: 555_555, stopped: false },
    ]);
    // 99% used and still taking videos: said as it is.
    budgetAnswer = () => used(550_000);
    await at(0);
    expect(reported().at(-1)).toMatchObject({ usedSeconds: 550_000, stopped: false });
    // Really closed: the measured time is passed on unchanged.
    budgetAnswer = () => used(553_600, true);
    await at(0);
    expect(reported().at(-1)).toMatchObject({ usedSeconds: 553_600, stopped: true });
  });
});

describe("VideoCopier", () => {
  it("answers 503 (try later) when its container cannot start", async () => {
    const answer = await new VideoCopier({}).fetch(
      new Request("http://copier/convert?mode=light", { method: "POST", body: "x" })
    );
    expect(answer.status).toBe(503);
  });

  it("has no reservation paths any more", async () => {
    const answer = await new VideoCopier({}).fetch(
      new Request("http://copier/reserve", { method: "POST" })
    );
    expect(answer.status).toBe(404);
  });
});

describe("video copies monthly budget", () => {
  /** The copier's own storage (its Durable Object storage). */
  function storage() {
    const saved = new Map<string, unknown>();
    return {
      saved,
      get: vi.fn(async (key: string) => saved.get(key)),
      put: vi.fn(async (key: string, value: unknown) => void saved.set(key, value)),
    };
  }
  const ask = (copier: VideoCopier) => copier.fetch(new Request("http://copier/budget"));
  const minute = 60_000;
  const start = Date.UTC(2026, 11, 5, 12);
  /** A copier whose conversions take `took` ms of the fake clock. */
  function working(took: () => number) {
    const store = storage();
    const container = {
      running: true,
      start: vi.fn(),
      setInactivityTimeout: vi.fn(async () => {}),
      getTcpPort: () => ({
        fetch: async (input: string) => {
          if (!String(input).endsWith("/health")) vi.setSystemTime(Date.now() + took());
          return new Response("ok");
        },
      }),
    };
    return { store, container, copier: new VideoCopier({ storage: store, container } as never) };
  }
  const convert = (copier: VideoCopier) =>
    copier.fetch(new Request("http://copier/convert?mode=light", { method: "POST", body: "x" }));
  const seconds = async (copier: VideoCopier) =>
    ((await (await ask(copier)).json()) as { seconds: number }).seconds;
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(start);
  });
  afterEach(() => vi.useRealTimers());

  it("counts a conversion plus the 2 minutes the instance stays up", async () => {
    const { copier } = working(() => 3 * minute);
    await convert(copier);
    expect(await seconds(copier)).toBe(5 * 60);
  });

  it("counts the idle minutes of conversions that follow each other once", async () => {
    const { copier } = working(() => minute);
    await convert(copier);
    await convert(copier);
    vi.setSystemTime(Date.now() + minute);
    await convert(copier);
    // Up from the first start to 2 minutes after the last end: 1+1+1+1+2.
    expect(await seconds(copier)).toBe(6 * 60);
    // Stopped in between: a new start is counted on its own.
    vi.setSystemTime(Date.now() + 30 * minute);
    await convert(copier);
    expect(await seconds(copier)).toBe(9 * 60);
  });

  it("still counts a conversion whose container failed", async () => {
    const { copier, container } = working(() => minute);
    container.setInactivityTimeout.mockRejectedValueOnce(new Error("gone"));
    expect((await convert(copier)).status).toBe(503);
    expect(await seconds(copier)).toBe(2 * 60);
  });

  it("starts nothing when the time cannot be counted", async () => {
    const { copier, store, container } = working(() => minute);
    store.put.mockRejectedValue(new Error("storage unavailable"));
    expect((await convert(copier)).status).toBe(503);
    expect(container.setInactivityTimeout).not.toHaveBeenCalled();
  });

  it("carries on from a count saved before counted time was kept", async () => {
    const { copier, store } = working(() => minute);
    store.saved.set("usage", { month: "2026-12", seconds: 600, alerted: false });
    await convert(copier);
    expect(await seconds(copier)).toBe(600 + 3 * 60);
  });

  it("counts minutes past midnight in the new month too, never less than it was up", async () => {
    vi.setSystemTime(Date.UTC(2026, 11, 31, 23, 58));
    const { copier } = working(() => minute);
    await convert(copier); // counted to 00:01
    vi.setSystemTime(Date.UTC(2027, 0, 1, 0, 0));
    expect(await seconds(copier)).toBe(60);
    await convert(copier); // up to 00:03
    expect(await seconds(copier)).toBe(3 * 60);
  });

  it("reuses verified open budget across consecutive idle ticks to avoid unnecessary DO wakes", async () => {
    jobs = [];
    const t0 = Date.UTC(2026, 11, 2, 11, 11);
    await worker.scheduled!({ cron: "* * * * *", scheduledTime: t0 }, env, {} as never);
    await worker.scheduled!({ cron: "* * * * *", scheduledTime: t0 + 60_000 }, env, {} as never);
    const budgetCalls = copier.fetch.mock.calls.filter(
      ([url]) => new URL(url).pathname === "/budget"
    );
    expect(budgetCalls).toHaveLength(1);
    expect(actions()).toEqual(["moves", "claim", "moves", "claim"]);
  });

  it("claims nothing and starts no container once the budget is used up", async () => {
    budgetAnswer = () =>
      Response.json({ open: false, seconds: 600_000, usedSeconds: 600_000, stopped: true });
    await run();
    expect(actions()).toEqual(["moves"]);
    expect(conversions()).toEqual([]);
  });

  it("fails the run (no heartbeat) when the copier cannot say", async () => {
    budgetAnswer = () => new Response("", { status: 500 });
    await expect(run()).rejects.toThrow("Copier budget answered HTTP 500");
    expect(actions()).toEqual(["moves"]);
  });

  it("closes when a whole video no longer fits below about $20, alerts once that month, and opens next month", async () => {
    const store = storage();
    const copier = new VideoCopier({ storage: store } as never);
    expect(await (await ask(copier)).json()).toMatchObject({ open: true, seconds: 0 });
    // $20 at $0.000036 a second: 555,555 seconds (about 154 hours).
    store.saved.set("usage", { month: "2026-12", seconds: 553_515, alerted: false });
    expect(await (await ask(copier)).json()).toMatchObject({ open: true });
    store.saved.set("usage", { month: "2026-12", seconds: 555_555, alerted: false });
    expect(await (await ask(copier)).json()).toMatchObject({ open: false });
    expect(await (await ask(copier)).json()).toMatchObject({ open: false });
    const alerts = vi
      .mocked(console.error)
      .mock.calls.filter(([line]) => line === "ALERT video copies budget reached");
    expect(alerts).toHaveLength(1);
    expect(alerts[0]![1]).toMatchObject({ month: "2026-12", budgetUsd: 20, estimatedUsd: 20 });
    vi.setSystemTime(Date.UTC(2027, 0, 1, 0, 1));
    const january = { open: true, seconds: 0, usedSeconds: 0, stopped: false };
    expect(await (await ask(copier)).json()).toEqual(january);
  });

  it("time set aside for a running video is no stop: only a budget that stays closed is", async () => {
    const store = storage();
    let finish = () => {};
    const container = {
      running: true,
      start: vi.fn(),
      setInactivityTimeout: vi.fn(async () => {}),
      getTcpPort: () => ({
        fetch: (input: string) =>
          String(input).endsWith("/health")
            ? Promise.resolve(new Response("ok"))
            : new Promise<Response>((done) => (finish = () => done(new Response("ok")))),
      }),
    };
    const copier = new VideoCopier({ storage: store, container } as never);
    const answer = async () => (await ask(copier)).json();
    const logged = () =>
      vi
        .mocked(console.error)
        .mock.calls.filter(([line]) => line === "ALERT video copies budget reached").length;
    // The last video that fits (553,515 is the last count that opens).
    store.saved.set("usage", { month: "2026-12", seconds: 553_000, alerted: false });
    const last = convert(copier);
    await vi.waitFor(() => expect(store.saved.get("usage")).toMatchObject({ seconds: 554_020 }));
    vi.setSystemTime(start + minute);
    // Closed for now, but 16 of its 17 minutes are only set aside.
    expect(await answer()).toMatchObject({ open: false, usedSeconds: 553_060, stopped: false });
    expect(logged()).toBe(0);
    finish();
    await last;
    // It took 1 minute and 2 idle ones: another video fits again.
    expect(await answer()).toMatchObject({ open: true, usedSeconds: 553_180, stopped: false });
    vi.setSystemTime(start + 60 * minute);
    const next = convert(copier);
    await vi.waitFor(() => expect(store.saved.get("usage")).toMatchObject({ seconds: 554_200 }));
    vi.setSystemTime(start + 70 * minute);
    finish();
    await next;
    // Nothing is running and no whole video fits any more: now it has stopped.
    const stopped = { open: false, usedSeconds: 553_900, stopped: true };
    expect(await answer()).toMatchObject(stopped);
    expect(await answer()).toMatchObject(stopped);
    expect(logged()).toBe(1);
  });

  it("starts nothing that could pass the budget: the longest run must still fit", async () => {
    const { copier, store, container } = working(() => 10 * minute);
    container.running = false;
    store.saved.set("usage", { month: "2026-12", seconds: 555_554, alerted: false });
    expect(await (await ask(copier)).json()).toMatchObject({ open: false });
    expect((await convert(copier)).status).toBe(503);
    expect(container.start).not.toHaveBeenCalled();
    expect(await seconds(copier)).toBe(555_554);
  });

  it("a video let through the budget check can finish all its copies inside it", async () => {
    const took = [10 * minute, minute, 2 * minute];
    const { copier, store } = working(() => took.shift()!);
    // The last count that opens: two whole runs (17 minutes each) still fit.
    store.saved.set("usage", { month: "2026-12", seconds: 555_555 - 2040, alerted: false });
    expect(await (await ask(copier)).json()).toMatchObject({ open: true });
    for (let copy = 0; copy < 3; copy++) expect((await convert(copier)).status).toBe(200);
    expect(await seconds(copier)).toBe(555_555 - 2040 + 15 * 60);
  });

  it("keeps the whole reservation when the final count cannot be saved", async () => {
    const { copier, store } = working(() => 10 * minute);
    const save = store.put.getMockImplementation()!;
    store.put.mockImplementationOnce(save).mockRejectedValueOnce(new Error("storage"));
    expect((await convert(copier)).status).toBe(200);
    // Never less than the 12 minutes it was up: the 17 set aside stay counted.
    expect(await seconds(copier)).toBe(17 * 60);
    // The next conversion settles the count again.
    vi.setSystemTime(Date.now() + minute);
    await convert(copier);
    expect(await seconds(copier)).toBe(23 * 60);
  });

  it("keeps the reservation of a conversion that never came back", async () => {
    const { copier, store } = working(() => 0);
    let stuck = true;
    const saved = store.saved;
    const container = {
      running: true,
      start: vi.fn(),
      setInactivityTimeout: vi.fn(async () => {}),
      getTcpPort: () => ({
        fetch: (input: string) =>
          !String(input).endsWith("/health") && stuck
            ? new Promise<Response>(() => {})
            : Promise.resolve(new Response("ok")),
      }),
    };
    void convert(new VideoCopier({ storage: store, container } as never));
    await vi.waitFor(() => expect(saved.get("usage")).toMatchObject({ seconds: 17 * 60 }));
    // The copier restarts; a later conversion adds only its own time.
    stuck = false;
    vi.setSystemTime(start + 60 * minute);
    await convert(copier);
    expect(await seconds(copier)).toBe(19 * 60);
  });

  it("two overlapping calls never give back each other's time", async () => {
    const store = storage();
    const release: (() => void)[] = [];
    const container = {
      running: true,
      start: vi.fn(),
      setInactivityTimeout: vi.fn(async () => {}),
      getTcpPort: () => ({
        fetch: (input: string) =>
          String(input).endsWith("/health")
            ? Promise.resolve(new Response("ok"))
            : new Promise<Response>((done) => release.push(() => done(new Response("ok")))),
      }),
    };
    const copier = new VideoCopier({ storage: store, container } as never);
    const first = convert(copier);
    await vi.waitFor(() => expect(release).toHaveLength(1));
    vi.setSystemTime(start + minute);
    const second = convert(copier);
    await vi.waitFor(() => expect(release).toHaveLength(2));
    vi.setSystemTime(start + 2 * minute);
    release[1]!();
    await second;
    // The first still runs: its reservation (to minute 17) stays.
    expect(await seconds(copier)).toBe(17 * 60);
    vi.setSystemTime(start + 10 * minute);
    release[0]!();
    await first;
    expect(await seconds(copier)).toBe(12 * 60);
  });

  it("starts nothing without storage to count in", async () => {
    const container = { running: false, start: vi.fn() };
    expect((await convert(new VideoCopier({ container } as never))).status).toBe(503);
    expect(container.start).not.toHaveBeenCalled();
  });

  it("never starts the container for budget calls", async () => {
    const container = { running: false, start: vi.fn() };
    const copier = new VideoCopier({ storage: storage(), container } as never);
    expect((await ask(copier)).status).toBe(200);
    expect(container.start).not.toHaveBeenCalled();
  });
});
