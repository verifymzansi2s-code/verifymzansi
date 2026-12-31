import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { staffGuard } from "@/test/staff-guard";
import { FoundationStaffReadError } from "@/lib/foundation/staff-read";
import AdminModerationPage from "./page";

const { readSession, readQueue, rpc, warn, mockRedirect } = vi.hoisted(() => ({
  warn: vi.fn(),
  rpc: vi.fn(),
  readSession: vi.fn(),
  readQueue: vi.fn(),
  mockRedirect: vi.fn(() => {
    throw new Error("NEXT_REDIRECT");
  }),
}));

vi.mock(
  "@/lib/auth/require-staff",
  async () => (await import("@/test/staff-guard")).staffGuardModule
);
vi.mock("@/lib/foundation/server-session", () => ({ readFoundationServerSession: readSession }));
vi.mock("@/lib/foundation/staff-moderation-queue", () => ({
  readStaffModerationQueue: readQueue,
}));
vi.mock("@/lib/utils/logger", () => ({
  createLogger: () => ({ debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() }),
}));
vi.mock("next/navigation", () => ({
  redirect: mockRedirect,
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn(), replace: vi.fn() }),
}));
vi.mock("@/components/admin/moderation/moderation-queue-client", () => ({
  ModerationQueueClient: ({ items }: { items: Array<{ title?: string; itemType: string }> }) => (
    <div>
      <p>queue-size:{items.length}</p>
      {items.map((item, index) => (
        <div key={`${item.itemType}-${index}`}>{`${item.itemType}:${item.title}`}</div>
      ))}
    </div>
  ),
}));

const api = { rpc };
/** The staff member's own ID check, as api.get_my_verification_case answers. */
const idCheck = (verified: boolean) => ({
  data: {
    case_id: null,
    version: null,
    verified,
    phone_verified: true,
    locality_confirmed: true,
    submission_pending: false,
    return_reason: null,
  },
  error: null,
});
const queue = (overrides: Record<string, unknown> = {}) => ({
  allItems: [
    { id: "listing-1", itemType: "listing", title: "Used iPhone 15" },
    { id: "business-1", itemType: "business", title: "Nomsa Beauty Studio" },
  ],
  totalWaiting: 2,
  claims: {},
  myClaims: 0,
  failedAreas: [],
  ...overrides,
});

describe("AdminModerationPage", () => {
  beforeEach(() => {
    staffGuard.reset();
    vi.clearAllMocks();
    readSession.mockResolvedValue({ api, user: { id: "staff-1" } });
    readQueue.mockResolvedValue(queue());
    rpc.mockResolvedValue(idCheck(true));
  });

  it("tells staff without an accepted ID check why the queue is empty", async () => {
    readQueue.mockResolvedValue(queue({ allItems: [], totalWaiting: 0 }));
    // An account may be allowed to post without an ID check of its own: only
    // the ID check counts here.
    rpc.mockImplementation(async (name: string) =>
      name === "get_my_verification_case"
        ? idCheck(false)
        : {
            data: { verification_ready: true, phone_verified: true, locality_confirmed: true },
            error: null,
          }
    );

    render(await AdminModerationPage());

    expect(
      screen.getByRole("heading", { name: "Finish your own ID check to review posts" })
    ).toBeInTheDocument();
    expect(screen.getByText(/hidden from you until then/)).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Go to my ID check" })).toHaveAttribute(
      "href",
      "/verification"
    );
    // Neither "0 pending", nor the empty queue, nor a claim button that finds nothing.
    expect(screen.queryByText("0 pending")).toBeNull();
    expect(screen.queryByText(/queue-size/)).toBeNull();
    expect(screen.queryByRole("button", { name: /Claim next/ })).toBeNull();
  });

  it.each([
    ["the ID check is accepted", () => Promise.resolve(idCheck(true)), null],
    [
      "the ID check cannot be read",
      () => Promise.reject(new Error("offline")),
      { reason: "request_failed" },
    ],
    [
      "the database refuses the read",
      () =>
        Promise.resolve({
          data: null,
          error: { code: "42501", message: "synthetic@example.test" },
        }),
      { reason: "rpc_error", code: "42501" },
    ],
    [
      "the refusal has no short code",
      () => Promise.resolve({ data: null, error: { code: "synthetic@example.test" } }),
      { reason: "rpc_error" },
    ],
    [
      "the answer is not understood",
      () => Promise.resolve({ data: {}, error: null }),
      { reason: "malformed" },
    ],
  ])("shows the usual empty queue when %s", async (_case, answer, logged) => {
    readQueue.mockResolvedValue(queue({ allItems: [], totalWaiting: 0 }));
    rpc.mockImplementation(answer);

    render(await AdminModerationPage());

    expect(screen.getByText("0 pending")).toBeInTheDocument();
    expect(screen.getByText("queue-size:0")).toBeInTheDocument();
    expect(screen.queryByText(/your own ID check/)).toBeNull();
    // The kind of failure is logged, never the database's own words.
    expect(warn.mock.calls).toEqual(logged ? [["Own ID check status unavailable", logged]] : []);
  });

  it("does not ask about the ID check while posts are shown", async () => {
    render(await AdminModerationPage());
    expect(rpc).not.toHaveBeenCalled();
  });

  it("shows the waiting items the database returns for this moderator", async () => {
    render(await AdminModerationPage());

    expect(staffGuard.requireStaff).toHaveBeenCalledWith("queue:view");
    expect(readQueue).toHaveBeenCalledWith(api, "staff-1");
    expect(screen.getByText("2 pending")).toBeInTheDocument();
    expect(screen.getByText("queue-size:2")).toBeInTheDocument();
    expect(screen.getByText("listing:Used iPhone 15")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("says how many items are not shown and which areas failed to load", async () => {
    readQueue.mockResolvedValue(queue({ totalWaiting: 120, failedAreas: ["Tourism & Events"] }));

    render(await AdminModerationPage());

    expect(screen.getByText("120 pending")).toBeInTheDocument();
    expect(screen.getByText(/Showing 2 of 120 waiting items/)).toBeInTheDocument();
    expect(screen.getByRole("alert")).toHaveTextContent("Tourism & Events");
  });

  it("sends staff to the two-step check when the database asks for it", async () => {
    readQueue.mockRejectedValue(new FoundationStaffReadError(403, true));

    await expect(AdminModerationPage()).rejects.toThrow("NEXT_REDIRECT");
    expect(mockRedirect).toHaveBeenCalledWith("/staff/two-step?next=%2Fadmin%2Fmoderation");
  });

  it("refuses to read the queue for a different signed-in account", async () => {
    readSession.mockResolvedValue({ api, user: { id: "someone-else" } });

    await expect(AdminModerationPage()).rejects.toBeInstanceOf(FoundationStaffReadError);
    expect(readQueue).not.toHaveBeenCalled();
  });
});
