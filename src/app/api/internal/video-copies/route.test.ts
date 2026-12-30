/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  finishVideoCopies,
  noteVideoBudget,
  openVideoCopySource,
  storeVideoCopy,
  storeVideoCover,
} from "@/lib/foundation/video-copy-jobs";
import {
  reserveIsolateUploadBytes,
  resetIsolateVideoUploadBudgetForTests,
} from "@/lib/media/isolate-upload-budget";
import { noteVideoMade, noteVideoWorkerSeen } from "@/lib/monitoring/video-readiness";
import { GET, POST, PUT } from "./route";

vi.mock("@/lib/foundation/service-api", () => ({
  createFoundationServiceApi: () => ({ marker: "service" }),
}));
vi.mock("@/lib/foundation/video-copy-jobs", async (original) => ({
  ...(await original<Record<string, unknown>>()),
  checkVideoCopiesHealth: vi.fn(async () => null),
  finishVideoCopies: vi.fn(async () => "recorded"),
  noteVideoBudget: vi.fn(async () => true),
  openVideoCopySource: vi.fn(),
  storeVideoCopy: vi.fn(),
  storeVideoCover: vi.fn(),
}));

vi.mock("@/lib/monitoring/video-readiness", () => ({
  noteVideoMade: vi.fn(),
  noteVideoWorkerSeen: vi.fn(),
}));

const SECRET = "v".repeat(40);
const OBJECT_ID = "00000000-0000-4000-8000-000000000001";
const CLAIM_ID = "00000000-0000-4000-8000-000000000002";
const OTHER_CLAIM_ID = "00000000-0000-4000-8000-000000000003";

beforeEach(() => {
  vi.clearAllMocks();
  resetIsolateVideoUploadBudgetForTests();
  vi.stubEnv("VIDEO_COPIES_SECRET", SECRET);
  vi.mocked(openVideoCopySource).mockResolvedValue({
    body: new ReadableStream({
      start(controller) {
        controller.enqueue(new Uint8Array([1, 2, 3, 4]));
        controller.close();
      },
    }),
    size: 4,
  });
  vi.mocked(storeVideoCopy).mockResolvedValue(null);
  vi.mocked(storeVideoCover).mockResolvedValue(null);
});

afterEach(() => {
  resetIsolateVideoUploadBudgetForTests();
  vi.unstubAllEnvs();
});

describe("/api/internal/video-copies budget report", () => {
  const report = (body: Record<string, unknown>) =>
    POST(
      new Request("https://verifymzansi.com/api/internal/video-copies", {
        method: "POST",
        headers: { Authorization: `Bearer ${SECRET}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "budget",
          usedSeconds: 550_000,
          budgetSeconds: 555_555,
          ...body,
        }),
      })
    );

  it("passes on whether the processor stopped, and refuses a report that does not say", async () => {
    for (const stopped of [false, true]) {
      expect((await report({ stopped })).status).toBe(200);
      expect(noteVideoBudget).toHaveBeenLastCalledWith(
        expect.objectContaining({ usedSeconds: 550_000, budgetSeconds: 555_555, stopped })
      );
    }
    vi.mocked(noteVideoBudget).mockClear();
    expect((await report({})).status).toBe(400);
    expect(noteVideoBudget).not.toHaveBeenCalled();
  });
});

describe("/api/internal/video-copies claim token header & isolate budget", () => {
  it("accepts the claim token via X-Video-Claim-Token header on GET without query token", async () => {
    const res = await GET(
      new Request(
        `https://verifymzansi.com/api/internal/video-copies?object=${OBJECT_ID}&source=played`,
        {
          headers: {
            Authorization: `Bearer ${SECRET}`,
            "X-Video-Claim-Token": CLAIM_ID,
          },
        }
      )
    );
    expect(res.status).toBe(200);
    expect(openVideoCopySource).toHaveBeenCalledWith(expect.anything(), {
      objectId: OBJECT_ID,
      claimToken: CLAIM_ID,
      source: "played",
    });
  });

  it("retains backwards-compatible query token fallback and refuses mismatched header+query tokens", async () => {
    const legacy = await GET(
      new Request(
        `https://verifymzansi.com/api/internal/video-copies?object=${OBJECT_ID}&token=${CLAIM_ID}&source=original`,
        {
          headers: { Authorization: `Bearer ${SECRET}` },
        }
      )
    );
    expect(legacy.status).toBe(200);

    const mismatched = await GET(
      new Request(
        `https://verifymzansi.com/api/internal/video-copies?object=${OBJECT_ID}&token=${OTHER_CLAIM_ID}&source=original`,
        {
          headers: {
            Authorization: `Bearer ${SECRET}`,
            "X-Video-Claim-Token": CLAIM_ID,
          },
        }
      )
    );
    expect(mismatched.status).toBe(400);
  });

  it("accepts X-Video-Claim-Token on PUT and sheds with 503 Retry-After when isolate budget is full", async () => {
    const ok = await PUT(
      new Request(
        `https://verifymzansi.com/api/internal/video-copies?object=${OBJECT_ID}&copy=light&original=100`,
        {
          method: "PUT",
          headers: {
            Authorization: `Bearer ${SECRET}`,
            "X-Video-Claim-Token": CLAIM_ID,
            "Content-Type": "video/mp4",
            "Content-Length": "4",
          },
          body: new Uint8Array([1, 2, 3, 4]),
        }
      )
    );
    expect(ok.status).toBe(200);
    expect(storeVideoCopy).toHaveBeenCalledWith(
      expect.anything(),
      { objectId: OBJECT_ID, claimToken: CLAIM_ID, copy: "light", originalBytes: 100 },
      new Uint8Array([1, 2, 3, 4])
    );

    const release = reserveIsolateUploadBytes(50 * 1024 * 1024);
    expect(release).not.toBeNull();
    try {
      const shed = await PUT(
        new Request(
          `https://verifymzansi.com/api/internal/video-copies?object=${OBJECT_ID}&copy=hd&original=40000000`,
          {
            method: "PUT",
            headers: {
              Authorization: `Bearer ${SECRET}`,
              "X-Video-Claim-Token": CLAIM_ID,
              "Content-Type": "video/mp4",
              "Content-Length": String(35 * 1024 * 1024),
            },
            body: new Uint8Array([1]),
          }
        )
      );
      expect(shed.status).toBe(503);
      expect(shed.headers.get("retry-after")).toBe("2");
    } finally {
      release?.();
    }
  });
});

describe("/api/internal/video-copies readiness", () => {
  const post = (body: Record<string, unknown>, secret = SECRET) =>
    POST(
      new Request("https://verifymzansi.com/api/internal/video-copies", {
        method: "POST",
        headers: { Authorization: `Bearer ${secret}`, "X-Video-Worker-Version": "release" },
        body: JSON.stringify(body),
      })
    );
  const finish = (end: Record<string, unknown>) =>
    post({
      action: "finish",
      objectId: OBJECT_ID,
      claimToken: CLAIM_ID,
      light: true,
      hd: false,
      outcome: "done",
      ...end,
    });

  it("notes the Worker's version only from the Worker itself", async () => {
    expect((await post({ action: "health" }, "x".repeat(40))).status).toBe(401);
    expect(noteVideoWorkerSeen).not.toHaveBeenCalled();
    expect((await post({ action: "health" })).status).toBe(200);
    const headers = vi.mocked(noteVideoWorkerSeen).mock.calls[0]![0];
    expect(headers.get("x-video-worker-version")).toBe("release");
  });

  it("counts a video as processed only when copies were made and recorded", async () => {
    await finish({ outcome: "failed", light: false });
    await finish({ outcome: "busy", light: false, hd: true });
    await finish({ light: false });
    vi.mocked(finishVideoCopies).mockResolvedValueOnce("removed");
    await finish({});
    expect(noteVideoMade).not.toHaveBeenCalled();
    await finish({});
    await finish({ hd: true, light: false });
    expect(vi.mocked(noteVideoMade).mock.calls.map(([, converted]) => converted)).toEqual([
      false,
      true,
    ]);
  });
});
