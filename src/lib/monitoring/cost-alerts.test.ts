/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => {
  const values = new Map<string, string>();
  return {
    values,
    store: {
      get: vi.fn(async (name: string) => values.get(name) ?? null),
      put: vi.fn(async (name: string, value: string) => {
        values.set(name, value);
      }),
      list: vi.fn(async ({ prefix }: { prefix: string }) => ({
        keys: [...values.keys()].filter((k) => k.startsWith(prefix)).map((name) => ({ name })),
        list_complete: true,
      })),
    } as {
      get: (name: string) => Promise<string | null>;
      put: (name: string, value: string) => Promise<void>;
      list: (options: { prefix: string }) => Promise<unknown>;
    } | null,
    send: vi.fn(
      async (
        _email: Record<string, unknown>
      ): Promise<{ success: boolean; error?: string; outcomeUnknown?: boolean }> => ({
        success: true,
      })
    ),
    captureMessage: vi.fn(),
  };
});
vi.mock("server-only", () => ({}));
vi.mock("@/lib/monitoring/free-plan-limits", () => ({
  counterStore: async () => mocks.store,
  EMAILS_DAILY_ALERT_AT: 80,
  IMAGES_INCLUDED_MONTHLY_TRANSFORMATIONS: 5000,
  IMAGES_MONTHLY_BUDGET: 25_000,
  PHOTOS_BUDGET_ALERT_AT: 20_000,
  PHOTOS_MONTHLY_ALERT_AT: 4000,
  STORAGE_ALERTS_AT_GB: [5, 7, 9],
}));
vi.mock("@sentry/nextjs", () => ({ captureMessage: mocks.captureMessage }));

import { SUPPORT_CONTACT_EMAIL } from "@/lib/contact-email";
import {
  noteEmailsSentToday,
  notePhotoTransformations,
  noteSignInEmailLimit,
  noteVideoBudget,
  noteVideosBehind,
  resetCostAlertsForTests,
  retryPendingAlerts,
} from "./cost-alerts";

const day = new Date("2026-12-05T10:00:00Z");
const after = (minutes: number) => new Date(day.getTime() + minutes * 60_000);
const queue = (late: number, exhausted = 0) => ({
  late,
  exhausted,
  waiting: late,
  active: 0,
  delayed: 0,
  failed: 0,
  oldest_waiting_minutes: 42,
});

beforeEach(() => {
  resetCostAlertsForTests();
  mocks.values.clear();
  mocks.send.mockClear();
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

describe("Free-plan cost alerts", () => {
  it("stays quiet below 80 emails a day and reads nothing", async () => {
    expect(await noteEmailsSentToday(79, day, mocks.send)).toBe(false);
    expect(await noteEmailsSentToday(Number.NaN, day, mocks.send)).toBe(false);
    expect(mocks.store!.get).not.toHaveBeenCalled();
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("emails the support address once a day while posted videos wait or failed", async () => {
    expect(await noteVideosBehind(queue(0), day, mocks.send)).toBe(false);
    expect(await noteVideosBehind(queue(2, 1), day, mocks.send)).toBe(true);
    expect(await noteVideosBehind(queue(3, 1), day, mocks.send)).toBe(false);
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: [SUPPORT_CONTACT_EMAIL],
        subject: "VerifyMzansi: 3 posted videos need attention",
      })
    );
  });

  it("emails the support address once a day when Auth's hourly email limit is reached", async () => {
    expect(await noteSignInEmailLimit(day, mocks.send)).toBe(true);
    expect(await noteSignInEmailLimit(day, mocks.send)).toBe(false);
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: [SUPPORT_CONTACT_EMAIL],
        idempotencyKey: "cost-alert/sign-in-emails/2026-12-05",
      })
    );
    expect(await noteSignInEmailLimit(new Date("2026-12-06T10:00:00Z"), mocks.send)).toBe(true);
  });

  it("emails the support address once at 80 emails, and not again that day", async () => {
    expect(await noteEmailsSentToday(80, day, mocks.send)).toBe(true);
    expect(await noteEmailsSentToday(81, day, mocks.send)).toBe(false);
    expect(await noteEmailsSentToday(95, new Date("2026-12-05T23:00:00Z"), mocks.send)).toBe(false);
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.send).toHaveBeenCalledWith(
      expect.objectContaining({
        to: [SUPPORT_CONTACT_EMAIL],
        idempotencyKey: "cost-alert/emails/2026-12-05",
        subject: "VerifyMzansi: 80 of 100 free emails sent on 5 December 2026",
      })
    );
    // A new day raises a new alert.
    expect(await noteEmailsSentToday(80, new Date("2026-12-06T00:05:00Z"), mocks.send)).toBe(true);
    expect(mocks.send).toHaveBeenCalledTimes(2);
  });

  it("does not repeat an alert another server copy already raised", async () => {
    mocks.values.set("cost-alert/emails/2026-12-05", "2026-12-05T09:00:00.000Z");
    expect(await noteEmailsSentToday(85, day, mocks.send)).toBe(false);
    expect(mocks.send).not.toHaveBeenCalled();
  });

  it("emails once at 4,000 photo transformations a month, and not again that month", async () => {
    expect(await notePhotoTransformations(3999, day, mocks.send)).toBe(false);
    expect(await notePhotoTransformations(4000, day, mocks.send)).toBe(true);
    expect(await notePhotoTransformations(4600, new Date("2026-12-28T12:00:00Z"), mocks.send)).toBe(
      false
    );
    resetCostAlertsForTests(); // a fresh server copy still finds the shared memory
    expect(await notePhotoTransformations(5000, new Date("2026-12-30T12:00:00Z"), mocks.send)).toBe(
      false
    );
    expect(mocks.send).toHaveBeenCalledTimes(1);
    expect(mocks.send).toHaveBeenCalledWith(
      expect.objectContaining({ idempotencyKey: "cost-alert/photos/2026-12" })
    );
    expect(await notePhotoTransformations(4000, new Date("2027-01-02T00:00:00Z"), mocks.send)).toBe(
      true
    );
  });

  it("emails once more at 80% of the monthly photo budget", async () => {
    expect(await notePhotoTransformations(4000, day, mocks.send)).toBe(true);
    expect(await notePhotoTransformations(19_999, day, mocks.send)).toBe(false);
    expect(await notePhotoTransformations(20_000, day, mocks.send)).toBe(true);
    expect(await notePhotoTransformations(30_000, day, mocks.send)).toBe(false);
    expect(mocks.send).toHaveBeenLastCalledWith(
      expect.objectContaining({ idempotencyKey: "cost-alert/photos-budget/2026-12" })
    );
  });

  describe("the month's video processing time", () => {
    const note = (usedSeconds: number, stopped: boolean, at = day) =>
      noteVideoBudget({ usedSeconds, budgetSeconds: 555_555, stopped }, at, mocks.send);
    const sent = () => mocks.send.mock.calls.map(([email]) => email.idempotencyKey);
    const [warned, ended] = [
      "cost-alert/video-budget-80/2026-12",
      "cost-alert/video-budget-used/2026-12",
    ];

    it("warns at 80%, says it stopped only when the processor did, each once a month", async () => {
      expect(await note(444_443, false)).toBe(false);
      expect(await note(444_444, false)).toBe(true);
      // 99% and even 100% used while it still takes videos is no stop.
      expect(await note(550_000, false)).toBe(false);
      expect(await note(553_515, false)).toBe(false);
      expect(await note(555_555, false)).toBe(false);
      expect(sent()).toEqual([warned]);
      expect(await note(553_516, true)).toBe(true);
      expect(await note(553_516, true)).toBe(false);
      expect(sent()).toEqual([warned, ended]);
      expect(String(mocks.send.mock.calls[1]![0].subject)).toContain("stopped for December 2026");
      // A new month (UTC) starts again.
      const january = new Date("2027-01-01T00:00:00Z");
      expect(await note(450_000, false, january)).toBe(true);
      expect(await note(554_000, true, january)).toBe(true);
      expect(sent().slice(2)).toEqual([
        "cost-alert/video-budget-80/2027-01",
        "cost-alert/video-budget-used/2027-01",
      ]);
    });

    it("tries the stop email again until it is accepted, then never again", async () => {
      mocks.send.mockResolvedValueOnce({ success: false, error: "daily quota" });
      expect(await note(554_000, true)).toBe(true);
      const later = new Date(day.getTime() + 6 * 60_000);
      expect(await note(554_000, true, later)).toBe(true);
      expect(await note(554_000, true, new Date(later.getTime() + 3_600_000))).toBe(false);
      expect(sent()).toEqual([ended, ended]);
      expect(mocks.send.mock.calls[1]).toEqual(mocks.send.mock.calls[0]);
    });
  });

  it("still alerts once per copy without the shared memory, and never throws", async () => {
    const store = mocks.store;
    mocks.store = null;
    try {
      mocks.send.mockRejectedValueOnce(new Error("provider down"));
      await expect(noteEmailsSentToday(90, day, mocks.send)).resolves.toBe(true);
      expect(await noteEmailsSentToday(91, day, mocks.send)).toBe(false);
    } finally {
      mocks.store = store;
    }
  });
});

describe("Delivery of a staff alert", () => {
  const key = "cost-alert/videos-behind/2026-12-05";
  const refused = { success: false, error: "provider unavailable" };
  /** Every email as the provider saw it. */
  const emails = () => mocks.send.mock.calls.map(([email]) => email);
  /** The 5-minute job, from `from` to `to` minutes, each run on a fresh server copy. */
  async function job(from: number, to: number) {
    for (let minute = from; minute <= to; minute += 5) {
      resetCostAlertsForTests();
      await retryPendingAlerts(after(minute), mocks.send);
    }
  }

  it("is sent again after a refused first email, also by a fresh server copy", async () => {
    mocks.send.mockResolvedValueOnce(refused);
    expect(await noteVideosBehind(queue(2), day, mocks.send)).toBe(true);
    expect(mocks.values.has(key)).toBe(false);
    await job(5, 60);
    expect(mocks.send).toHaveBeenCalledTimes(2);
    expect(mocks.values.has(key)).toBe(true);
  });

  it("is sent once a short outage ends, with waits that grow, word for word the same", async () => {
    mocks.send.mockResolvedValueOnce(refused).mockRejectedValueOnce(new Error("timeout"));
    mocks.send.mockResolvedValueOnce(refused);
    await noteVideosBehind(queue(2), day, mocks.send);
    // The queue has changed meanwhile: the kept email has not.
    await noteVideosBehind(queue(9), after(5), mocks.send);
    await job(10, 120);
    expect(mocks.send).toHaveBeenCalledTimes(4);
    expect(new Set(emails().map((email) => JSON.stringify(email))).size).toBe(1);
  });

  it("outlasts a used-up daily allowance, which opens again at midnight", async () => {
    const midnight = 14 * 60;
    let clock = 0;
    mocks.send.mockImplementation(async () => (clock < midnight ? refused : { success: true }));
    try {
      await noteVideosBehind(queue(2), day, mocks.send);
      for (clock = 5; clock <= 24 * 60; clock += 5) await job(clock, clock);
      // Its day is over by then: what arrives is one late notice about that day.
      expect(mocks.values.get(key)).toMatch(/^expired unsent /);
      expect(mocks.values.has(`${key}/late`)).toBe(true);
      expect(emails().at(-1)!.idempotencyKey).toBe(`${key}/late`);
      expect(emails().filter((email) => email.idempotencyKey === key).length).toBeLessThan(9);
    } finally {
      mocks.send.mockImplementation(async () => ({ success: true }));
    }
  });

  it("gives up after 9 tries within the provider's 24 hours, and says so", async () => {
    mocks.send.mockImplementation(async () => refused);
    try {
      const stop = { usedSeconds: 555_000, budgetSeconds: 555_555, stopped: true };
      await noteVideoBudget(stop, day, mocks.send);
      await job(5, 47 * 60);
      expect(mocks.send).toHaveBeenCalledTimes(9);
      expect(vi.mocked(console.error).mock.calls.flat().join(" ")).toContain("given up");
    } finally {
      mocks.send.mockImplementation(async () => ({ success: true }));
    }
  });

  it("is sent once by several server copies at the same moment", async () => {
    // The provider: a repeated key with the same content answers the first email
    // again, with other content (or while it is being sent) it is refused.
    const accepted = new Map<string, string>();
    let delivered = 0;
    mocks.send.mockImplementation(async (email) => {
      const id = String(email.idempotencyKey);
      const content = JSON.stringify(email);
      const first = accepted.get(id);
      if (first === undefined) {
        accepted.set(id, content);
        delivered++;
        return { success: true };
      }
      return first === content
        ? { success: true }
        : { success: false, error: "409", outcomeUnknown: true, keyAlreadyUsed: true };
    });
    try {
      const copies = await Promise.all(
        [2, 3, 4].map(async (late) => {
          vi.resetModules();
          return { copy: await import("./cost-alerts"), late };
        })
      );
      await Promise.all(
        copies.map(({ copy, late }) => copy.noteVideosBehind(queue(late), day, mocks.send))
      );
      for (const { copy } of copies) await copy.retryPendingAlerts(after(5), mocks.send);
      await job(10, 600);
      expect(delivered).toBe(1);
      expect(mocks.values.has(key)).toBe(true);
      expect(mocks.send.mock.calls.length).toBeLessThanOrEqual(6);
    } finally {
      mocks.send.mockImplementation(async () => ({ success: true }));
    }
  });

  it("is never counted as delivered while a try is only said to be in progress", async () => {
    const busy = { success: false, error: "409", outcomeUnknown: true, keyAlreadyUsed: false };
    for (let n = 0; n < 3; n++) mocks.send.mockResolvedValueOnce(busy);
    await noteVideosBehind(queue(2), day, mocks.send);
    await job(5, 45);
    expect(mocks.values.has(key)).toBe(false);
    await job(55, 600);
    expect(mocks.values.has(key)).toBe(true);
    expect(mocks.send).toHaveBeenCalledTimes(4);
  });

  it("counts as delivered when the provider twice says the key was already used", async () => {
    const repeat = { success: false, error: "409", outcomeUnknown: true, keyAlreadyUsed: true };
    mocks.send.mockResolvedValueOnce(repeat).mockResolvedValueOnce(repeat);
    await noteVideosBehind(queue(2), day, mocks.send);
    await job(5, 600);
    expect(mocks.send).toHaveBeenCalledTimes(2);
    expect(mocks.values.has(key)).toBe(true);
  });

  it("is followed up when the server copy stopped while sending", async () => {
    let started = () => {};
    const sending = new Promise<void>((resolve) => (started = resolve));
    mocks.send.mockImplementationOnce(() => {
      started();
      return new Promise(() => {});
    });
    void noteVideosBehind(queue(2), day, mocks.send);
    await sending;
    vi.resetModules();
    const other = await import("./cost-alerts");
    await other.retryPendingAlerts(after(5), mocks.send);
    expect(mocks.send).toHaveBeenCalledTimes(2);
    expect(mocks.values.has(key)).toBe(true);
  });

  it("keeps trying from its own memory while the shared memory is unreachable", async () => {
    const store = mocks.store;
    mocks.store = {
      get: async () => Promise.reject(new Error("KV down")),
      put: async () => Promise.reject(new Error("KV down")),
      list: async () => Promise.reject(new Error("KV down")),
    };
    try {
      mocks.send.mockResolvedValueOnce(refused);
      await noteVideosBehind(queue(2), day, mocks.send);
      expect(await retryPendingAlerts(after(4), mocks.send)).toBe(0);
      expect(await retryPendingAlerts(after(5), mocks.send)).toBe(1);
      expect(await retryPendingAlerts(after(30), mocks.send)).toBe(0);
      expect(mocks.send).toHaveBeenCalledTimes(2);
    } finally {
      mocks.store = store;
    }
  });
});

describe("A warning whose day or month has ended", () => {
  const at = (iso: string) => new Date(iso);
  const refused = { success: false, error: "quota" };
  const stop = { usedSeconds: 555_000, budgetSeconds: 555_555, stopped: true };
  const sentKeys = () => mocks.send.mock.calls.map(([email]) => email.idempotencyKey);
  const lastEmail = () => mocks.send.mock.calls.at(-1)![0];

  it("names its own day or month in every message", async () => {
    await noteVideoBudget(stop, day, mocks.send);
    await noteVideoBudget({ ...stop, usedSeconds: 450_000, stopped: false }, day, mocks.send);
    await notePhotoTransformations(4000, day, mocks.send);
    await notePhotoTransformations(20_000, day, mocks.send);
    await noteEmailsSentToday(80, day, mocks.send);
    await noteSignInEmailLimit(day, mocks.send);
    await noteVideosBehind(queue(2), day, mocks.send);
    expect(mocks.send).toHaveBeenCalledTimes(7);
    for (const [email] of mocks.send.mock.calls) {
      const text = `${email.subject} ${email.title} ${email.intro} ${JSON.stringify(email.sections)}`;
      expect(String(email.intro), text).toMatch(/December 2026/);
      expect(text).not.toMatch(/\b(today|this month|the month's|until the 1st)\b/i);
    }
  });

  it("is never delivered as if it were about the new month", async () => {
    mocks.send.mockResolvedValue(refused);
    for (const time of ["23:00", "23:05", "23:20", "23:50"]) {
      await noteVideoBudget(stop, at(`2026-12-31T${time}:00Z`), mocks.send);
      resetCostAlertsForTests(); // the process restarts between the tries
    }
    expect(new Set(sentKeys())).toEqual(new Set(["cost-alert/video-budget-used/2026-12"]));
    mocks.send.mockClear();
    mocks.send.mockResolvedValue({ success: true });
    await retryPendingAlerts(at("2027-01-01T00:50:00Z"), mocks.send);
    expect(sentKeys()).toEqual(["cost-alert/video-budget-used/2026-12/late"]);
    expect(lastEmail().subject).toBe(
      "VerifyMzansi: late notice about December 2026: Monthly video processing time used up"
    );
    expect(lastEmail().intro).toMatch(
      /^This warning is about December 2026 \(UTC\), which has ended\./
    );
    // The first message stays on record, marked as not delivered.
    expect(mocks.values.get("cost-alert/video-budget-used/2026-12")).toMatch(/^expired unsent /);
    expect(mocks.values.get("cost-alert-pending/cost-alert/video-budget-used/2026-12")).toContain(
      '"firstAt"'
    );
    // Once only, also by another copy.
    resetCostAlertsForTests();
    await retryPendingAlerts(at("2027-01-01T01:50:00Z"), mocks.send);
    expect(mocks.send).toHaveBeenCalledTimes(1);
  });

  it("is still tried, word for word, while its month lasts, and a new stop is a new message", async () => {
    mocks.send.mockResolvedValueOnce(refused);
    await noteVideoBudget(stop, at("2026-12-31T23:40:00Z"), mocks.send);
    await retryPendingAlerts(at("2026-12-31T23:59:00Z"), mocks.send);
    expect(mocks.send.mock.calls[1]![0]).toEqual(mocks.send.mock.calls[0]![0]);
    await noteVideoBudget(stop, at("2027-01-30T10:00:00Z"), mocks.send);
    expect(sentKeys().at(-1)).toBe("cost-alert/video-budget-used/2027-01");
    expect(String(lastEmail().subject)).toContain("January 2027");
  });

  it("gives way to the new day's own warning about the same thing", async () => {
    mocks.send.mockResolvedValueOnce(refused);
    await noteVideosBehind(queue(2), at("2026-12-05T23:58:00Z"), mocks.send);
    await noteVideosBehind(queue(3), at("2026-12-06T00:01:00Z"), mocks.send);
    await retryPendingAlerts(at("2026-12-06T00:05:00Z"), mocks.send);
    expect(sentKeys()).toEqual([
      "cost-alert/videos-behind/2026-12-05",
      "cost-alert/videos-behind/2026-12-06",
    ]);
  });

  it("tells about a day that ended, and tries that notice again too", async () => {
    mocks.send.mockResolvedValue(refused);
    await noteEmailsSentToday(85, at("2026-12-05T23:50:00Z"), mocks.send);
    await retryPendingAlerts(at("2026-12-06T00:05:00Z"), mocks.send);
    mocks.send.mockResolvedValue({ success: true });
    await retryPendingAlerts(at("2026-12-06T00:11:00Z"), mocks.send);
    expect(sentKeys()).toEqual([
      "cost-alert/emails/2026-12-05",
      "cost-alert/emails/2026-12-05/late",
      "cost-alert/emails/2026-12-05/late",
    ]);
    expect(String(lastEmail().subject)).toContain("late notice about 5 December 2026");
    expect(mocks.send.mock.calls[2]![0]).toEqual(mocks.send.mock.calls[1]![0]);
  });
});
