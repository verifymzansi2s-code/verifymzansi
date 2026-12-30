/** @vitest-environment node */
import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const countOutcomes = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("server-only", () => ({}));
vi.mock("@/lib/monitoring/outcome-counts", () => ({ countOutcomes }));

import { POST } from "./route";

const SITE = "https://verifymzansi.com";
const PHONE =
  "Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36";
let address = 0;

function send(body: unknown, headers: Record<string, string> = {}) {
  return POST(
    new NextRequest(`${SITE}/api/analytics/outcome`, {
      method: "POST",
      headers: {
        origin: SITE,
        "content-type": "application/json",
        "user-agent": PHONE,
        "cf-connecting-ip": `203.0.113.${address}`,
        ...headers,
      },
      body: JSON.stringify(body),
    })
  );
}

// LIM-APP-analytics-outcome-rate
describe("POST /api/analytics/outcome", () => {
  beforeEach(() => {
    vi.stubEnv("NEXT_PUBLIC_APP_URL", SITE);
    countOutcomes.mockClear();
    address += 1;
  });

  it("adds only the numbers", async () => {
    expect((await send({ counts: { video_started: 3, upload_no_answer: 1 } })).status).toBe(204);
    expect(countOutcomes).toHaveBeenCalledExactlyOnceWith({
      video_started: 3,
      upload_no_answer: 1,
    });
  });

  it.each([
    ["a name of the server's own", { counts: { upload_ok: 1 } }],
    ["an unknown name", { counts: { anything: 1 } }],
    ["too many at once", { counts: { video_started: 51 } }],
    ["a negative number", { counts: { video_started: -1 } }],
    ["anything beside the counts", { counts: { video_started: 1 }, page: "/listing/1" }],
  ])("refuses %s", async (_what, body) => {
    expect((await send(body)).status).toBe(400);
    expect(countOutcomes).not.toHaveBeenCalled();
  });

  it("refuses another website and ignores robots", async () => {
    const body = { counts: { video_failed: 1 } };
    expect((await send(body, { origin: "https://example.com" })).status).toBe(403);
    expect((await send(body, { "user-agent": "Googlebot/2.1" })).status).toBe(204);
    expect(countOutcomes).not.toHaveBeenCalled();
  });

  it("counts at most 30 messages a minute from one address", async () => {
    for (let i = 0; i < 32; i++)
      expect((await send({ counts: { video_started: 1 } })).status).toBe(204);
    expect(countOutcomes).toHaveBeenCalledTimes(30);
  });
});
