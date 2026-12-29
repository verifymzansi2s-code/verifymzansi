/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";

const cloudflare = vi.hoisted(() => ({ env: {} as Record<string, unknown> }));
vi.mock("server-only", () => ({}));
vi.mock("@opennextjs/cloudflare", () => ({ getCloudflareContext: async () => cloudflare }));
vi.mock("@sentry/nextjs", () => ({ captureMessage: vi.fn() }));

import { resetCostAlertsForTests } from "./cost-alerts";
import {
  countAnswer,
  PARTIAL_FAILURE_HEADER,
  countOutcomes,
  failingNow,
  readAccountEmails,
  readOutcomes,
  watchOutcomes,
  type OutcomeCounts,
} from "./outcome-counts";

const env = { CF_ANALYTICS_API_TOKEN: "secret-token", CF_ACCOUNT_ID: "account" };
const at = new Date("2026-12-29T10:00:00Z");
const rows = (data: unknown) => Response.json({ data });
const emailRows = (groups: Array<[date: string, status: string, count: number]>) =>
  Response.json({
    data: {
      viewer: {
        accounts: [
          {
            emailSendingAdaptiveGroups: groups.map(([date, status, count]) => ({
              count,
              dimensions: { date, status },
            })),
          },
        ],
      },
    },
    errors: null,
  });

/** Answers each of the two questions. */
const answers = (outcomes: () => Response, emails: () => Response) =>
  vi.fn(async (url: RequestInfo | URL) =>
    String(url).endsWith("/sql") ? outcomes() : emails()
  ) as unknown as typeof fetch;

beforeEach(() => {
  cloudflare.env = {};
  resetCostAlertsForTests();
});

describe("counting", () => {
  it.each([
    [200, "ok"],
    [207, "refused"],
    [400, "refused"],
    [429, "refused"],
    [500, "failed"],
    [503, "failed"],
  ])("an answer %i counts as %s, and is passed on unchanged", async (status, result) => {
    const writeDataPoint = vi.fn();
    cloudflare.env = { OUTCOMES: { writeDataPoint } };
    const response = new Response(null, { status });
    expect(await countAnswer("upload", response)).toBe(response);
    const name = `upload_${result}`;
    expect(writeDataPoint).toHaveBeenCalledExactlyOnceWith({
      indexes: [name],
      blobs: [name],
      doubles: [1],
    });
  });

  it("does not count 'busy, try again': the phone does", async () => {
    const writeDataPoint = vi.fn();
    cloudflare.env = { OUTCOMES: { writeDataPoint } };
    const busy = new Response(null, { status: 503, headers: { "Retry-After": "2" } });
    expect(await countAnswer("upload", busy)).toBe(busy);
    expect(writeDataPoint).not.toHaveBeenCalled();
  });

  it("counts an enquiry the site could not take, and a group the server failed in part", async () => {
    const writeDataPoint = vi.fn();
    cloudflare.env = { OUTCOMES: { writeDataPoint } };
    await countAnswer(
      "enquiry",
      new Response(null, { status: 503, headers: { "Retry-After": "60" } })
    );
    await countAnswer(
      "upload",
      new Response(null, { status: 207, headers: { [PARTIAL_FAILURE_HEADER]: "server" } })
    );
    expect(writeDataPoint.mock.calls.map(([point]) => point.blobs[0])).toEqual([
      "enquiry_failed",
      "upload_failed",
    ]);
  });

  it("never fails its caller", async () => {
    await expect(countOutcomes({ upload_ok: 1 })).resolves.toBeUndefined();
    cloudflare.env = {
      OUTCOMES: {
        writeDataPoint: () => {
          throw new Error("refused");
        },
      },
    };
    await expect(countOutcomes({ upload_ok: 1 })).resolves.toBeUndefined();
  });
});

describe("reading", () => {
  it("fills in what was not counted with 0", async () => {
    const read = await readOutcomes(
      env,
      answers(
        () => rows([{ name: "upload_failed", day: 2.0, week: "7" }]),
        () => emailRows([])
      )
    );
    expect(read).toMatchObject({
      status: "ok",
      value: { day: { upload_failed: 2, upload_ok: 0 }, week: { upload_failed: 7 } },
    });
  });

  it("reads the counts of its own site: staging never reads the live ones", async () => {
    const asked = async (environment?: string) => {
      const fetchImpl = vi.fn(async (_url: unknown, _init?: RequestInit) => rows([]));
      await readOutcomes(
        { ...env, ENVIRONMENT: environment },
        fetchImpl as unknown as typeof fetch
      );
      return /FROM (\w+)/.exec(String(fetchImpl.mock.calls[0]![1]!.body))![1];
    };
    expect(await asked("staging")).toBe("verifymzansi_outcomes_staging");
    expect(await asked("production")).toBe("verifymzansi_outcomes");
    expect(await asked()).toBe("verifymzansi_outcomes");
  });

  it("counts emails still on their way as sent, and every other state as failed", async () => {
    const read = await readAccountEmails(
      at,
      env,
      answers(
        () => rows([]),
        () =>
          emailRows([
            ["2026-12-29", "delivered", 5],
            ["2026-12-29", "sent", 1],
            ["2026-12-29", "deliveryFailed", 2],
            ["2026-12-27", "spamRejection", 1],
          ])
      )
    );
    expect(read).toEqual({
      status: "ok",
      value: { day: { sent: 8, failed: 2 }, week: { sent: 9, failed: 3 } },
    });
  });

  it("says when it is not connected or could not be read, never 0", async () => {
    const refused = answers(
      () => new Response("no", { status: 403 }),
      () => Response.json({ data: null, errors: [{ message: "no" }] })
    );
    expect(await readOutcomes({}, refused)).toEqual({ status: "not_connected" });
    expect(refused).not.toHaveBeenCalled();
    expect(await readOutcomes(env, refused)).toEqual({ status: "error" });
    expect(await readAccountEmails(at, env, refused)).toEqual({ status: "error" });
  });
});

const day = (counts: Partial<OutcomeCounts["day"]>) =>
  new Proxy(counts, {
    get: (all, name) => all[name as keyof typeof all] ?? 0,
  }) as OutcomeCounts["day"];

describe("the warning", () => {
  it("needs at least 5, and one in five", () => {
    expect(failingNow(day({ upload_failed: 4 }), null)).toEqual([]);
    expect(failingNow(day({ upload_failed: 5, upload_ok: 21 }), null)).toEqual([]);
    expect(failingNow(day({ upload_failed: 3, upload_no_answer: 2, upload_ok: 20 }), null)).toEqual(
      [{ kind: "uploads", text: "5 of 25 uploads in the last 24 hours" }]
    );
    expect(failingNow(day({ video_not_started: 5 }), { sent: 9, failed: 5 })).toEqual([
      { kind: "videos", text: "5 of 5 videos in the last 24 hours" },
      { kind: "emails", text: "5 of 9 sign-up and password emails today" },
    ]);
  });

  it("does not count refusals: any number can be made by a robot", () => {
    expect(failingNow(day({ enquiry_refused: 5000, enquiry_failed: 5 }), null)).toEqual([
      { kind: "enquiries", text: "5 of 5 enquiries in the last 24 hours" },
    ]);
  });

  function sharedMemory() {
    const kept = new Map<string, string>();
    cloudflare.env = {
      OTP_RATE_LIMITS: {
        get: async (key: string) => kept.get(key) ?? null,
        put: async (key: string, value: string) => void kept.set(key, value),
      },
    };
    return kept;
  }

  it("asks Cloudflare once an hour and emails each problem once", async () => {
    const kept = sharedMemory();
    const send = vi.fn(async (_email: { subject: string }) => ({ success: true }));
    const ask = answers(
      () => rows([{ name: "enquiry_failed", day: 6, week: 6 }]),
      () => emailRows([["2026-12-29", "delivered", 160]])
    );
    await watchOutcomes(at, send as never, env, ask);
    await watchOutcomes(at, send as never, env, ask);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(send.mock.calls.map(([email]) => email.subject)).toEqual([
      "VerifyMzansi: many failures: 6 of 6 enquiries in the last 24 hours",
      "VerifyMzansi: 160 of 200 sign-up and password emails sent on 29 December 2026",
    ]);
    kept.delete("outcome-counts/checked");
    await watchOutcomes(at, send as never, env, ask);
    expect(send).toHaveBeenCalledTimes(2);
  });

  it("still emails about another kind that starts to fail later the same day", async () => {
    const kept = sharedMemory();
    const send = vi.fn(async (_email: { subject: string }) => ({ success: true }));
    const failed = [{ name: "video_failed", day: 5, week: 5 }];
    const ask = answers(
      () => rows(failed),
      () => emailRows([])
    );
    await watchOutcomes(at, send as never, env, ask);
    failed.push({ name: "upload_failed", day: 7, week: 7 });
    kept.delete("outcome-counts/checked");
    await watchOutcomes(at, send as never, env, ask);
    expect(send.mock.calls.map(([email]) => email.subject)).toEqual([
      "VerifyMzansi: many failures: 5 of 5 videos in the last 24 hours",
      "VerifyMzansi: many failures: 7 of 7 uploads in the last 24 hours",
    ]);
  });

  it("stays quiet when all is well, not connected, or without the shared memory", async () => {
    const send = vi.fn();
    const ask = answers(
      () => rows([{ name: "upload_ok", day: 50, week: 90 }]),
      () => emailRows([["2026-12-29", "delivered", 159]])
    );
    await watchOutcomes(at, send, env, ask);
    await watchOutcomes(at, send, {}, ask);
    expect(ask).not.toHaveBeenCalled();
    sharedMemory();
    await watchOutcomes(at, send, env, ask);
    expect(ask).toHaveBeenCalledTimes(2);
    expect(send).not.toHaveBeenCalled();
  });
});
