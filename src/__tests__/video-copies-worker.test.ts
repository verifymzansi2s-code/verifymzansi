/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import worker, { VideoCopier } from "../../workers/video-copies";

const objectId = "0f8fad5b-d9cb-469f-a165-70867728950e";
const claimUuid = "7c9e6679-7425-40de-944b-e07fc1f90ae7";
/** Not a minute of the hour's first run, so no health check is sent. */
const scheduledTime = Date.UTC(2026, 11, 2, 10, 30);

type Answer = (init: RequestInit) => Response;
let jobs: unknown[];
let storeAnswer: Answer;
let containerAnswer: (mode: string) => Response;
let movesAnswer: () => Response;
let coverAnswer: () => Response;
let finishAnswer: () => Response;
const app = vi.fn(async (url: string, init: RequestInit = {}) => {
  const method = init.method ?? "GET";
  if (method === "POST") {
    const body = JSON.parse(String(init.body)) as { action: string };
    if (body.action === "claim") return Response.json({ jobs });
    if (body.action === "moves") return movesAnswer();
    if (body.action === "cover") return coverAnswer();
    if (body.action === "finish") return finishAnswer();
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
  vi.spyOn(console, "error").mockImplementation(() => {});
  jobs = [job(false)];
  storeAnswer = () => Response.json({ stored: true });
  containerAnswer = () => mp4();
  movesAnswer = () => Response.json({ moved: 0 });
  coverAnswer = () => Response.json({ needed: false });
  finishAnswer = () => Response.json({ result: "recorded" });
  budgetAnswer = () => Response.json({ open: true, seconds: 0 });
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

describe("video copies hourly health check", () => {
  it("asks once an hour, on the hour's first run", async () => {
    jobs = [];
    const hour = Date.UTC(2026, 11, 2, 14, 0);
    for (const minutes of [0, 1, 4, 5, 59])
      await worker.scheduled!(
        { cron: "* * * * *", scheduledTime: hour + minutes * 60_000 },
        env,
        {} as never
      );
    expect(actions().filter((action) => action === "health")).toHaveLength(1);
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

  it("does not count the same minutes in two months", async () => {
    vi.setSystemTime(Date.UTC(2026, 11, 31, 23, 58));
    const { copier } = working(() => minute);
    await convert(copier); // counted to 00:01
    vi.setSystemTime(Date.UTC(2027, 0, 1, 0, 0));
    await convert(copier); // up to 00:03
    expect(await seconds(copier)).toBe(2 * 60);
  });

  it("reuses verified open budget across consecutive idle ticks to avoid unnecessary DO wakes", async () => {
    jobs = [];
    const t0 = Date.UTC(2026, 11, 2, 11, 10);
    await worker.scheduled!({ cron: "* * * * *", scheduledTime: t0 }, env, {} as never);
    await worker.scheduled!({ cron: "* * * * *", scheduledTime: t0 + 60_000 }, env, {} as never);
    const budgetCalls = copier.fetch.mock.calls.filter(
      ([url]) => new URL(url).pathname === "/budget"
    );
    expect(budgetCalls).toHaveLength(1);
    expect(actions()).toEqual(["moves", "claim", "moves", "claim"]);
  });

  it("claims nothing and starts no container once the budget is used up", async () => {
    budgetAnswer = () => Response.json({ open: false, seconds: 600_000 });
    await run();
    expect(actions()).toEqual(["moves"]);
    expect(conversions()).toEqual([]);
  });

  it("fails the run (no heartbeat) when the copier cannot say", async () => {
    budgetAnswer = () => new Response("", { status: 500 });
    await expect(run()).rejects.toThrow("Copier budget answered HTTP 500");
    expect(actions()).toEqual(["moves"]);
  });

  it("closes at about $20 of running time, alerts once that month, and opens next month", async () => {
    const store = storage();
    const copier = new VideoCopier({ storage: store } as never);
    expect(await (await ask(copier)).json()).toEqual({ open: true, seconds: 0 });
    // $20 at $0.000036 a second: 555,555 seconds (about 154 hours).
    store.saved.set("usage", { month: "2026-12", seconds: 555_554, alerted: false });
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
    expect(await (await ask(copier)).json()).toEqual({ open: true, seconds: 0 });
  });

  it("never starts the container for budget calls", async () => {
    const container = { running: false, start: vi.fn() };
    const copier = new VideoCopier({ storage: storage(), container } as never);
    expect((await ask(copier)).status).toBe(200);
    expect(container.start).not.toHaveBeenCalled();
  });
});
