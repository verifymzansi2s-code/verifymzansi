/** @vitest-environment node */
import { beforeEach, describe, expect, it, vi } from "vitest";

const values = vi.hoisted(() => new Map<string, string>());
const memory = vi.hoisted(() => ({ broken: false, puts: 0 }));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/monitoring/free-plan-limits", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  counterStore: async () => ({
    get: async (key: string) => {
      if (memory.broken) throw new Error("unreachable");
      return values.get(key) ?? null;
    },
    put: async (key: string, value: string) => {
      memory.puts++;
      values.set(key, value);
    },
  }),
}));
vi.mock("@sentry/nextjs", () => ({ captureMessage: vi.fn() }));

import { resetCostAlertsForTests } from "./cost-alerts";
import {
  noteVideoMade,
  noteVideoWorkerSeen,
  noteWrongContainer,
  readVideoReadiness,
  watchVideoReadiness,
} from "./video-readiness";

const NEW = "a".repeat(40);
const OLD = "b".repeat(40);
const at = (minutes: number) => new Date(Date.UTC(2026, 11, 29, 8, minutes));
/** The website's release, live since 08:00. */
const website = { version: NEW, since: at(0).getTime() };
const from = (version: string | null, container = "current") =>
  new Headers({
    ...(version ? { "X-Video-Worker-Version": version } : {}),
    "X-Video-Container": container,
  });
const send = vi.fn(async (_email: Record<string, unknown>) => ({ success: true }));
const status = async (minutes: number) => (await readVideoReadiness(at(minutes), website)).status;

beforeEach(() => {
  values.clear();
  memory.broken = false;
  memory.puts = 0;
  send.mockClear();
  resetCostAlertsForTests();
  for (const level of ["error", "warn", "info", "log"] as const)
    vi.spyOn(console, level).mockImplementation(() => {});
});

describe("Video readiness", () => {
  it("a website release whose video Worker did not deploy is never ready", async () => {
    // The earlier Worker goes on calling, and even processing videos.
    await noteVideoWorkerSeen(from(OLD), at(5));
    await noteVideoMade(from(OLD), true, at(6));
    expect(await status(10)).toBe("other_version");
    // A Worker from before versions were named, too.
    await noteVideoWorkerSeen(from(null), at(20));
    expect(await status(21)).toBe("other_version");
  });

  it("is verified only by a conversion of this release, Worker and container", async () => {
    await noteVideoWorkerSeen(from(NEW), at(1));
    await noteVideoMade(from(OLD), true, at(0));
    expect(await status(2)).toBe("not_tested");
    await noteVideoMade(from(NEW), false, at(5));
    expect(await status(6)).toBe("conversion_not_tested");
    await noteVideoMade(from(NEW), true, at(7));
    expect(await readVideoReadiness(at(8), website)).toEqual({
      status: "verified",
      at: at(7).toISOString(),
    });
    // The next ordinary video does not take it back; the next release does.
    await noteVideoMade(from(NEW), false, at(9));
    expect(await status(10)).toBe("verified");
    expect((await readVideoReadiness(at(10), { ...website, version: "c".repeat(40) })).status).toBe(
      "other_version"
    );
  });

  it("takes 'working' back when another container answers, until a new conversion", async () => {
    await noteVideoWorkerSeen(from(NEW), at(85));
    await noteVideoMade(from(NEW), true, at(66));
    expect(await status(67)).toBe("verified");
    await noteVideoMade(from(NEW, "other"), false, at(68));
    expect(await readVideoReadiness(at(69), website)).toEqual({
      status: "other_container",
      at: at(68).toISOString(),
    });
    expect(await watchVideoReadiness(at(69), send, website)).toBe("other_container");
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]![0]).toMatchObject({
      intro: expect.stringContaining("another container program"),
    });
    // A light copy that went well proves nothing about conversions.
    await noteVideoMade(from(NEW), false, at(70));
    expect(await status(71)).toBe("other_container");
    await noteVideoMade(from(NEW), true, at(72));
    expect(await status(73)).toBe("verified");
  });

  it("shows an earlier container finishing during a release, without an email", async () => {
    await noteVideoWorkerSeen(from(NEW), at(60));
    await noteVideoMade(from(NEW, "other"), true, at(4));
    expect(await watchVideoReadiness(at(61), send, website)).toBe("other_container");
    expect(send).not.toHaveBeenCalled();
    // The next release starts afresh.
    await noteVideoWorkerSeen(from(OLD), at(62));
    expect((await readVideoReadiness(at(63), { ...website, version: OLD })).status).toBe(
      "not_tested"
    );
  });

  it("has to prove itself again when the same release is deployed again", async () => {
    await noteVideoWorkerSeen(from(NEW), at(5));
    await noteVideoMade(from(NEW), true, at(6));
    expect(await status(10)).toBe("verified");
    const again = { version: NEW, since: at(20).getTime() };
    await noteVideoWorkerSeen(from(NEW), at(25));
    expect((await readVideoReadiness(at(26), again)).status).toBe("not_tested");
    await noteVideoMade(from(NEW), true, at(27));
    expect((await readVideoReadiness(at(28), again)).status).toBe("verified");
  });

  it("has to prove itself again when an earlier release is put back", async () => {
    await noteVideoWorkerSeen(from(NEW), at(5));
    await noteVideoMade(from(NEW), true, at(6));
    expect(await status(10)).toBe("verified");
    const next = { version: OLD, since: at(20).getTime() };
    expect((await readVideoReadiness(at(21), next)).status).toBe("other_version");
    // Back to the first one: its own date is still 08:00.
    await noteVideoWorkerSeen(from(NEW), at(31));
    expect(await status(32)).toBe("not_tested");
    await noteVideoMade(from(NEW), true, at(33));
    expect(await status(34)).toBe("verified");
    // An hour of patience again, counted from the return.
    expect(await watchVideoReadiness(at(80), send, website)).toBeNull();
  });

  it("takes 'working' back when a video fails in another container", async () => {
    await noteVideoWorkerSeen(from(NEW), at(5));
    await noteVideoMade(from(NEW), true, at(6));
    await noteWrongContainer(from(NEW), at(7));
    await noteWrongContainer(from(NEW, "none"), at(7));
    expect(await status(8)).toBe("verified");
    await noteWrongContainer(from(NEW, "other"), at(9));
    expect(await status(10)).toBe("other_container");
  });

  it("emails a day later when nothing was converted since an early mismatch", async () => {
    await noteVideoMade(from(NEW, "other"), true, at(10));
    const next = 24 * 60 + 11;
    await noteVideoWorkerSeen(from(NEW), at(next));
    expect(await watchVideoReadiness(at(next), send, website)).toBe("other_container");
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("says when the Worker went silent, whatever it did before", async () => {
    expect(await readVideoReadiness(at(1), website)).toEqual({ status: "silent", at: null });
    await noteVideoWorkerSeen(from(NEW), at(1));
    await noteVideoMade(from(NEW), true, at(2));
    expect(await status(30)).toBe("verified");
    expect(await status(31)).toBe("silent");
  });

  it("writes at most every 10 minutes, but a new version at once", async () => {
    for (let minute = 0; minute < 60; minute += 5) await noteVideoWorkerSeen(from(NEW), at(minute));
    expect(memory.puts).toBe(6);
    await noteVideoWorkerSeen(from(OLD), at(56));
    expect(memory.puts).toBe(7);
  });

  it("takes no odd version, and never throws", async () => {
    await noteVideoMade(from("<script>"), true, at(1));
    await noteVideoWorkerSeen(from("x y"), at(1));
    expect([...values.keys()]).toEqual(["video-copies/seen"]);
    expect(values.get("video-copies/seen")).toContain('"none"');
    expect(await readVideoReadiness(at(1))).toEqual({ status: "unknown" }); // not on Cloudflare
    memory.broken = true;
    await noteVideoMade(from(NEW), true, at(2));
    await noteVideoWorkerSeen(from(NEW), at(2));
    expect(await status(2)).toBe("unknown");
  });

  it("emails staff once a day while it is not ready, an hour after a release", async () => {
    await noteVideoWorkerSeen(from(OLD), at(55));
    expect(await watchVideoReadiness(at(59), send, website)).toBeNull();
    expect(await watchVideoReadiness(at(60), send, website)).toBe("other_version");
    expect(await watchVideoReadiness(at(65), send, website)).toBe("other_version");
    expect(send).toHaveBeenCalledOnce();
    expect(send.mock.calls[0]![0]).toMatchObject({
      idempotencyKey: "cost-alert/video-not-ready-other_version/2026-12-29",
      intro: expect.stringContaining("runs another release than the website"),
    });
    expect(await watchVideoReadiness(at(60), send)).toBeNull(); // not on Cloudflare
  });

  it("sends nothing while it runs this release, tested or not", async () => {
    await noteVideoWorkerSeen(from(NEW), at(60));
    expect(await watchVideoReadiness(at(61), send, website)).toBe("not_tested");
    expect(send).not.toHaveBeenCalled();
  });
});
