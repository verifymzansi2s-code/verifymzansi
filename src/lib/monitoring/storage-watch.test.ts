/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";

const values = vi.hoisted(() => new Map<string, string>());
vi.mock("server-only", () => ({}));
vi.mock("@/lib/monitoring/free-plan-limits", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  counterStore: async () => ({
    get: async (key: string) => values.get(key) ?? null,
    put: async (key: string, value: string) => void values.set(key, value),
  }),
}));
vi.mock("@sentry/nextjs", () => ({ captureMessage: vi.fn() }));

import { resetCostAlertsForTests } from "./cost-alerts";
import { forecastStorage, watchStorage } from "./storage-watch";

const env = { CF_ANALYTICS_API_TOKEN: "synthetic-token", CF_ACCOUNT_ID: "a".repeat(32) };
const day = (n: number) => new Date(Date.UTC(2026, 11, n, 6));
const send = vi.fn(async (_email: Record<string, unknown>) => ({ success: true }));
const row = (bucketName: string, datetime: string, payloadSize: number) => ({
  max: { payloadSize, metadataSize: 0 },
  dimensions: { bucketName, datetime },
});
/** Cloudflare's answer: two buckets, with an older and larger sample of one. */
const answers = (gigabytes: number) =>
  vi.fn<typeof fetch>(async () =>
    Response.json({
      data: {
        viewer: {
          accounts: [
            {
              r2StorageAdaptiveGroups: [
                row("public", "2026-12-05T05:00:00Z", (gigabytes - 1) * 1e9),
                row("private", "2026-12-05T04:00:00Z", 1e9),
                row("public", "2026-12-04T05:00:00Z", 99e9),
              ],
            },
          ],
        },
      },
      errors: null,
    })
  );

beforeEach(() => {
  values.clear();
  send.mockClear();
  resetCostAlertsForTests();
  for (const level of ["error", "warn", "info", "log"] as const)
    vi.spyOn(console, level).mockImplementation(() => {});
});

describe("Storage watch", () => {
  it("adds up every bucket's newest size, once a day", async () => {
    const ask = answers(4.9);
    expect(await watchStorage(day(5), send, env, ask)).toBeCloseTo(4.9e9);
    expect(await watchStorage(day(5), send, env, ask)).toBeNull();
    expect(ask).toHaveBeenCalledOnce();
    expect(await watchStorage(day(6), send, env, ask)).toBeCloseTo(4.9e9);
    expect(send).not.toHaveBeenCalled();
  });

  it("emails once a month at 5, 7 and 9 GB", async () => {
    const sizes = [4.9, 5, 6.9, 7.2, 8, 9.1, 12];
    for (const [n, size] of sizes.entries())
      await watchStorage(day(n + 5), send, env, answers(size));
    expect(send.mock.calls.map(([email]) => email.idempotencyKey)).toEqual([
      "cost-alert/storage-5/2026-12",
      "cost-alert/storage-7/2026-12",
      "cost-alert/storage-9/2026-12",
    ]);
  });

  it("forecasts from the measured days once there are 7", async () => {
    for (let n = 1; n <= 9; n++) await watchStorage(day(n), send, env, answers(4.2 + n / 10));
    const email = send.mock.calls.at(-1)![0];
    expect(String(email.intro)).toContain("reaches 10 GB around 2027-01-27");
    expect(String(email.intro)).toContain("3.0 GB a month");
  });

  it("measures nothing without the token, and asks hourly at most while refused", async () => {
    const refused = vi.fn<typeof fetch>(async () => new Response("", { status: 403 }));
    expect(await watchStorage(day(1), send, {}, refused)).toBeNull();
    expect(refused).not.toHaveBeenCalled();
    await watchStorage(day(1), send, env, refused);
    await watchStorage(day(1), send, env, refused);
    expect(refused).toHaveBeenCalledOnce();
    expect(JSON.stringify(vi.mocked(console.warn).mock.calls)).not.toContain("synthetic-token");
  });

  it("says so when the size could not be read for 3 days", async () => {
    await watchStorage(day(1), send, env, answers(2));
    const refused = vi.fn<typeof fetch>(async () => new Response("", { status: 403 }));
    for (let n = 2; n <= 6; n++) {
      values.delete("storage-watch/checked-failed"); // its hour has passed
      await watchStorage(day(n), send, env, refused);
    }
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]![0].idempotencyKey).toBe("cost-alert/storage-unread/2026-12");
  });
});

describe("Storage forecast", () => {
  const grow = (days: number, perDay: number) =>
    Object.fromEntries(
      Array.from({ length: days }, (_, n) => [
        day(n + 1)
          .toISOString()
          .slice(0, 10),
        1e9 + n * perDay,
      ])
    );
  it("needs a week and real growth", () => {
    expect(forecastStorage(grow(7, 1e8))).toBeNull();
    expect(forecastStorage(grow(8, 0))).toBeNull();
    expect(forecastStorage(grow(8, -1e8))).toBeNull();
    expect(forecastStorage(grow(8, 1e8))!.bytesPerDay).toBeCloseTo(1e8);
  });
  it("names no date more than a year away", () => {
    expect(forecastStorage(grow(10, 1e6))!.fullOn).toBeNull();
  });
});
