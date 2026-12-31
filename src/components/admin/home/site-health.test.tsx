import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("server-only", () => ({}));
vi.mock("@/lib/foundation/server-session", () => ({ readFoundationServerSession: vi.fn() }));
vi.mock("@/lib/foundation/staff-costs", () => ({ readFoundationStaffCosts: vi.fn() }));
vi.mock("@/lib/foundation/operations-health", () => ({ readStaffOperationsHealth: vi.fn() }));
vi.mock("@/lib/monitoring/cloudflare", () => ({ readCloudflareTraffic: vi.fn() }));
vi.mock("@/lib/monitoring/storage-watch", () => ({ readStorageWatch: vi.fn() }));
vi.mock("@/lib/monitoring/outcome-counts", () => ({
  readOutcomes: vi.fn(),
  readAccountEmails: vi.fn(),
}));
vi.mock("@/lib/monitoring/video-readiness", () => ({ readVideoReadiness: vi.fn() }));

import {
  CostsCard,
  DatabaseCard,
  EmailCard,
  FailuresCard,
  storageProblem,
  storageText,
  TrafficCard,
  usageText,
  VideoCard,
} from "./site-health";

const line = (metric: string, used: string | null, free: string | null, extra = {}) => ({
  metric,
  label: metric === "database_bytes" ? "Database size" : "Stored files",
  unit: "bytes" as const,
  provider: "Supabase",
  period: "current" as const,
  measurement: "database_observation" as const,
  billing_scope: "project" as const,
  source_url: null,
  used,
  free_quantity: free,
  percent_of_free: null,
  level: "ok" as const,
  overage_note: "Free plan about 500 MB",
  verified_on: null,
  ...extra,
});
const costs = {
  generated_at: "2026-12-01T10:00:00Z",
  lines: [
    line("database_bytes", String(125 * 1024 * 1024), String(500 * 1024 * 1024)),
    line("object_storage_bytes", String(2 * 1024 ** 3), String(10 * 1024 ** 3)),
  ],
} as unknown as Parameters<typeof DatabaseCard>[0]["costs"];

describe("website health cards", () => {
  it("says Not connected or Could not load, never zero", () => {
    const { rerender } = render(<TrafficCard traffic={{ status: "not_connected" }} />);
    expect(screen.getByText("Not connected")).toBeInTheDocument();
    rerender(<TrafficCard traffic={{ status: "error" }} />);
    expect(screen.getByText("Could not load")).toBeInTheDocument();
    rerender(<DatabaseCard costs={null} storage={{ status: "not_connected" }} />);
    expect(screen.getAllByText("Could not load")).toHaveLength(2);
    expect(screen.getByText("Not connected")).toBeInTheDocument();
    rerender(<EmailCard emails={null} />);
    expect(screen.getByText("Could not load")).toBeInTheDocument();
    rerender(<CostsCard costs={null} />);
    expect(screen.getByText("Could not load")).toBeInTheDocument();
    expect(screen.queryByText(/all clear/i)).not.toBeInTheDocument();
  });

  it("shows today and the week from Cloudflare", () => {
    render(
      <TrafficCard
        traffic={{
          status: "ok",
          today: { visitors: 12, pageViews: 30, requests: 300, serverErrors: 2 },
          week: { visitors: 52, pageViews: 130, requests: 1200, serverErrors: 5 },
        }}
      />
    );
    expect(screen.getByText("12 · 52")).toBeInTheDocument();
    expect(screen.getByText("2 · 5")).toBeInTheDocument();
  });

  it("shows the database and storage against their plan limits", () => {
    render(
      <DatabaseCard costs={costs} storage={{ status: "ok", bytes: 5.24e9, day: "2026-12-29" }} />
    );
    expect(screen.getByText("5.2 GB of 10 GB on 29 December")).toBeInTheDocument();
    expect(screen.getByText("125 MB of 500 MB (25%)")).toBeInTheDocument();
    expect(screen.getByText("2 GB of 10 GB (20%)")).toBeInTheDocument();
  });

  it("shows email waiting and stuck from our own send list", () => {
    render(<EmailCard emails={{ waiting: 3, stuck: 1, items: [] } as never} />);
    expect(screen.getByText("3")).toBeInTheDocument();
    expect(screen.getByText("1")).toBeInTheDocument();
  });

  it("words a line it could not measure", () => {
    expect(storageText({ status: "not_measured" })).toBe("Not measured yet");
    expect(storageText({ status: "error" })).toBe("Could not load");
    expect(usageText(undefined)).toBe("Could not load");
    expect(usageText(line("x", null, "1") as never)).toBe("Could not load");
  });

  it("says when the storage size is not complete, and why", () => {
    const known = { status: "ok" as const, bytes: 9.2e9, day: "2026-12-01" };
    const { rerender } = render(<DatabaseCard costs={costs} storage={known} />);
    expect(screen.queryByText(/not up to date/i)).not.toBeInTheDocument();
    const incomplete = { since: "2026-12-02", reason: "no recent size for backups" };
    rerender(<DatabaseCard costs={costs} storage={{ ...known, incomplete }} />);
    expect(screen.getByText("9.2 GB of 10 GB on 1 December")).toBeInTheDocument();
    expect(
      screen.getByText(
        "Not up to date: no complete size since 2 December (no recent size for backups). The real size may be higher."
      )
    ).toBeInTheDocument();
    expect(storageProblem({ status: "not_measured", reason: incomplete.reason })).toBe(
      "No complete size yet: no recent size for backups."
    );
    expect(storageProblem({ status: "not_connected" })).toBeNull();
  });

  it("calls video processing working only once this release converted a video", () => {
    const at = "2026-12-29T10:00:00.000Z";
    const { rerender } = render(<VideoCard video={{ status: "verified", at }} />);
    expect(screen.getByText("Working")).toBeInTheDocument();
    for (const [video, state] of [
      [{ status: "unknown" }, "Not connected"],
      [{ status: "silent", at: null }, "Not running"],
      [{ status: "silent", at }, "Not running"],
      [{ status: "other_version", at }, "Not ready"],
      [{ status: "not_tested" }, "Not tested"],
      [{ status: "conversion_not_tested", at }, "Partly tested"],
    ] as const) {
      rerender(<VideoCard video={video} />);
      expect(screen.getByText(state)).toBeInTheDocument();
      expect(screen.queryByText("Working")).not.toBeInTheDocument();
    }
  });

  it("shows what failed for people, or why there is no figure", () => {
    const none = {
      upload_ok: 0,
      upload_refused: 0,
      upload_failed: 0,
      upload_no_answer: 0,
      enquiry_ok: 0,
      enquiry_refused: 0,
      enquiry_failed: 0,
      video_started: 0,
      video_slow: 0,
      video_not_started: 0,
      video_failed: 0,
      video_stalled: 0,
    };
    const day = { ...none, upload_ok: 8, upload_refused: 9, upload_failed: 1, upload_no_answer: 1 };
    const week = { ...day, video_started: 90, video_slow: 6, video_failed: 4, video_stalled: 1 };
    const { rerender } = render(
      <FailuresCard
        outcomes={{ status: "ok", value: { day, week } }}
        emails={{
          status: "ok",
          value: { day: { sent: 3, failed: 0 }, week: { sent: 20, failed: 2 } },
        }}
      />
    );
    expect(screen.getByText("2 of 10 · 2 of 10")).toBeInTheDocument();
    expect(screen.getByText("0 of 0 · 4 of 100")).toBeInTheDocument();
    // Late starts and stops are different things: a video can do both.
    expect(screen.getByText("0 of 0 · 6 of 96")).toBeInTheDocument();
    expect(screen.getByText("0 of 0 · 1 of 96")).toBeInTheDocument();
    expect(screen.getByText("0 of 3 · 2 of 20")).toBeInTheDocument();
    rerender(<FailuresCard outcomes={{ status: "error" }} emails={{ status: "not_connected" }} />);
    expect(screen.getAllByText("Could not load")).toHaveLength(5);
    expect(screen.getByText("Not connected")).toBeInTheDocument();
  });
});
