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
import { forecastStorage, readStorageWatch, watchStorage } from "./storage-watch";

const env = {
  CF_ANALYTICS_API_TOKEN: "synthetic-token",
  CF_ACCOUNT_ID: "a".repeat(32),
  R2_PUBLIC_BUCKET: "public",
  R2_PRIVATE_BUCKET: "private",
};
const day = (n: number) => new Date(Date.UTC(2026, 11, n, 6));
const send = vi.fn(async (_email: Record<string, unknown>) => ({ success: true }));
const row = (bucketName: string, datetime: string, payloadSize: number) => ({
  max: { payloadSize, metadataSize: 0 },
  dimensions: { bucketName, datetime },
});
type Row = ReturnType<typeof row>;
/** Cloudflare's answer; the times are hours before the question. */
const answering = (rows: (ago: (hours: number) => string) => Row[]) =>
  vi.fn<typeof fetch>(async (_url, init) => {
    const { now } = (JSON.parse(String(init?.body)) as { variables: { now: string } }).variables;
    const ago = (hours: number) => new Date(Date.parse(now) - hours * 3_600_000).toISOString();
    return Response.json({
      data: { viewer: { accounts: [{ r2StorageAdaptiveGroups: rows(ago) }] } },
      errors: null,
    });
  });
/** Two buckets, with an older and larger sample of one. */
const answers = (gigabytes: number) =>
  answering((ago) => [
    row("public", ago(1), (gigabytes - 1) * 1e9),
    row("private", ago(2), 1e9),
    row("public", ago(25), 99e9),
  ]);
const history = () =>
  JSON.parse(values.get("storage-watch/history") ?? "null") as {
    days: Record<string, number>;
  } | null;
const nextHour = () => values.delete("storage-watch/checked-failed");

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

describe("The price in the storage email", () => {
  it("names Cloudflare's price from 2027 and the cost past the free 10 GB", async () => {
    const { noteStorageSize } = await import("./cost-alerts");
    const sent = vi.fn(async (_email: { intro: string }) => true);
    await noteStorageSize(
      { gigabytes: 110, forecast: null },
      new Date("2027-04-01T08:00:00Z"),
      sent as never
    );
    const [email] = sent.mock.calls[0]!;
    expect(email.intro).toContain("costs about US$0.0185 a month (now about US$1.85 a month)");
  });
});

describe("An incomplete storage answer", () => {
  const only = (...names: string[]) =>
    answering((ago) => names.map((name) => row(name, ago(1), 0.5e9)));

  it("is never saved as the total, keeps the last one, and is asked again", async () => {
    await watchStorage(day(1), send, env, answers(4));
    const before = history();
    const cases: Record<string, ReturnType<typeof answering>> = {
      "a missing bucket": only("public"),
      "a stale bucket": answering((ago) => [
        row("public", ago(1), 3e9),
        row("private", ago(46), 1e9),
      ]),
      "an answer cut short": answering((ago) => [
        ...Array.from({ length: 9_999 }, () => row("public", ago(1), 3e9)),
        row("private", ago(1), 1e9),
      ]),
    };
    for (const [what, ask] of Object.entries(cases)) {
      nextHour();
      expect(await watchStorage(day(2), send, env, ask), what).toBeNull();
      expect(history()!.days, what).toEqual(before!.days);
      expect(await readStorageWatch(env, day(2)), what).toMatchObject({
        status: "ok",
        day: "2026-12-01",
        bytes: 4e9,
        incomplete: { since: "2026-12-02" },
      });
      // Not in the same hour; the day is not ticked off.
      expect(await watchStorage(day(2), send, env, ask)).toBeNull();
      expect(ask, what).toHaveBeenCalledOnce();
    }
    nextHour();
    expect(await watchStorage(day(2), send, env, answers(4.4))).toBeCloseTo(4.4e9);
    expect(Object.keys(history()!.days)).toEqual(["2026-12-01", "2026-12-02"]);
    expect(send).not.toHaveBeenCalled();
  });

  it("still warns when what is there already passes 9 GB, once", async () => {
    await watchStorage(day(1), send, env, answers(8.6));
    const partial = answering((ago) => [row("public", ago(1), 9.2e9)]);
    await watchStorage(day(2), send, env, partial);
    nextHour();
    await watchStorage(day(2), send, env, partial);
    nextHour();
    await watchStorage(day(2), send, env, answers(9.8));
    expect(send.mock.calls.map(([email]) => email.idempotencyKey)).toEqual([
      "cost-alert/storage-7/2026-12",
      "cost-alert/storage-9/2026-12",
    ]);
    expect(String(send.mock.calls[1]![0].subject)).toContain("at least 9.2 GB");
  });

  it("names the bucket after 3 days, and never drops it by itself", async () => {
    await watchStorage(day(1), send, env, only("public", "private", "other"));
    for (let n = 2; n <= 20; n++) {
      nextHour();
      expect(await watchStorage(day(n), send, env, only("public", "private")), `${n}`).toBeNull();
    }
    expect(send).toHaveBeenCalledOnce();
    const email = String(send.mock.calls[0]![0].intro);
    expect(email).toContain("no recent size for other");
    expect(email).toContain("STORAGE_RETIRED_BUCKETS");
  });

  it("never drops the site's own buckets, and accepts an empty one", async () => {
    await watchStorage(day(1), send, env, only("public", "private"));
    for (let n = 2; n <= 20; n++) {
      nextHour();
      expect(await watchStorage(day(n), send, env, only("public"))).toBeNull();
    }
    nextHour();
    const empty = answering((ago) => [row("eu_public", ago(1), 2e9), row("private", ago(1), 0)]);
    expect(await watchStorage(day(20), send, env, empty)).toBe(2e9);
  });
});

describe("The backup bucket", () => {
  const withBackups = { ...env, STORAGE_WATCH_BUCKETS: "backups" };
  const sizes = (gigabytes: Record<string, number>) =>
    answering((ago) =>
      Object.entries(gigabytes).map(([name, size]) => row(name, ago(1), size * 1e9))
    );

  it("missing for eight days or more: the last total stays, marked as not complete", async () => {
    await watchStorage(
      day(1),
      send,
      withBackups,
      sizes({ public: 0.5, private: 0.5, backups: 8.2 })
    );
    for (let n = 2; n <= 12; n++) {
      nextHour();
      const ask = sizes({ public: 0.5, private: 0.5 });
      expect(await watchStorage(day(n), send, withBackups, ask), `${n}`).toBeNull();
      expect(await readStorageWatch(withBackups, day(n)), `${n}`).toEqual({
        status: "ok",
        day: "2026-12-01",
        bytes: 9.2e9,
        incomplete: { since: "2026-12-02", reason: "no recent size for backups" },
      });
    }
  });

  it("missing from the very first reading: no total, and it says why", async () => {
    const ask = sizes({ public: 0.5, private: 0.5 });
    expect(await watchStorage(day(1), send, withBackups, ask)).toBeNull();
    expect(await readStorageWatch(withBackups, day(1))).toEqual({
      status: "not_measured",
      reason: "no recent size for backups",
    });
    nextHour();
    await watchStorage(day(4), send, withBackups, ask);
    expect(String(send.mock.calls[0]![0].intro)).toContain("no recent size for backups");
  });

  it("a bucket first seen in an incomplete answer is expected from then on", async () => {
    await watchStorage(day(1), send, withBackups, sizes({ public: 0.5, private: 0.5, other: 3 }));
    nextHour();
    const ask = sizes({ public: 0.5, private: 0.5, backups: 1 });
    expect(await watchStorage(day(1), send, withBackups, ask)).toBeNull();
    // A refused call in between does not hide which bucket is missing.
    nextHour();
    const refused = vi.fn<typeof fetch>(async () => new Response("", { status: 403 }));
    await watchStorage(day(2), send, withBackups, refused);
    expect(await readStorageWatch(withBackups, day(2))).toEqual({
      status: "not_measured",
      reason: "no recent size for other",
    });
  });

  it("really empty: zero is a size", async () => {
    const ask = sizes({ public: 0.5, private: 0.5, backups: 0 });
    expect(await watchStorage(day(1), send, withBackups, ask)).toBe(1e9);
    expect(await readStorageWatch(withBackups, day(1))).toEqual({
      status: "ok",
      day: "2026-12-01",
      bytes: 1e9,
    });
  });

  it("left out only once its retirement is written down, and never one that is still expected", async () => {
    await watchStorage(day(1), send, env, sizes({ public: 0.5, private: 0.5, eu_old: 3 }));
    nextHour();
    const ask = sizes({ public: 0.5, private: 0.5 });
    expect(await watchStorage(day(2), send, env, ask)).toBeNull();
    nextHour();
    const retired = { ...env, STORAGE_RETIRED_BUCKETS: "old, private" };
    expect(await watchStorage(day(3), send, retired, sizes({ public: 0.5 }))).toBeNull();
    nextHour();
    expect(await watchStorage(day(3), send, retired, ask)).toBe(1e9);
    // Retired, but it still holds files: they are billed, so they count.
    nextHour();
    const back = sizes({ public: 0.5, private: 0.5, eu_old: 3 });
    expect(await watchStorage(day(4), send, retired, back)).toBe(4e9);
  });

  it("back again above 9 GB: the total is new and the warning goes out", async () => {
    await watchStorage(
      day(1),
      send,
      withBackups,
      sizes({ public: 0.5, private: 0.5, backups: 7.2 })
    );
    for (let n = 2; n <= 9; n++) {
      nextHour();
      await watchStorage(day(n), send, withBackups, sizes({ public: 0.5, private: 0.5 }));
    }
    nextHour();
    const ask = sizes({ public: 0.6, private: 0.5, backups: 8.2 });
    expect(await watchStorage(day(10), send, withBackups, ask)).toBeCloseTo(9.3e9);
    expect(await readStorageWatch(withBackups, day(10))).toEqual({
      status: "ok",
      day: "2026-12-10",
      bytes: expect.closeTo(9.3e9, -3),
    });
    expect(send.mock.calls.map(([email]) => email.idempotencyKey)).toEqual([
      "cost-alert/storage-7/2026-12",
      "cost-alert/storage-unread/2026-12",
      "cost-alert/storage-9/2026-12",
    ]);
  });

  it("is named in the production settings as the backup job names it", async () => {
    const { readFileSync } = await import("node:fs");
    const bucket = /BACKUP_BUCKET: (\S+)/.exec(
      readFileSync(".github/workflows/database-backup.yml", "utf8")
    )![1];
    const { parse } = await import("smol-toml");
    const settings = parse(readFileSync("wrangler.toml", "utf8")) as {
      env: { production: { vars: Record<string, string> } };
    };
    expect(settings.env.production.vars.STORAGE_WATCH_BUCKETS).toBe(bucket);
  });
});

describe("Storage on the admin home", () => {
  it("marks a total that is days old, also when the job itself stopped", async () => {
    await watchStorage(day(1), send, env, answers(4));
    expect(await readStorageWatch(env, day(2))).toEqual({
      status: "ok",
      day: "2026-12-01",
      bytes: 4e9,
    });
    expect(await readStorageWatch(env, day(4))).toMatchObject({
      incomplete: { since: "2026-12-02", reason: null },
    });
  });

  it("says what is missing instead of a number", async () => {
    for (const name of Object.keys(env))
      expect(await readStorageWatch({ ...env, [name]: undefined }), name).toEqual({
        status: "not_connected",
      });
    expect(await readStorageWatch(env)).toEqual({ status: "not_measured" });
    values.set("storage-watch/history", "{broken");
    expect(await readStorageWatch(env)).toEqual({ status: "error" });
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
