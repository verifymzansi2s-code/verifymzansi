import { render, screen, within } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/foundation/member-activity", () => ({
  readEnquiryTotals: async () => ({ received: 3, unread: 2 }),
}));
vi.mock("@/lib/foundation/server-session", () => ({
  readFoundationServerUser: vi.fn(async () => ({ id: "member-1" })),
  readFoundationServerSession: vi.fn(async () => ({
    api: {},
    account: { account_id: "member-1" },
  })),
}));
vi.mock("@/lib/foundation/post-manager", () => ({
  readRestoredPostManager: vi.fn(async () => {
    throw new Error("unavailable");
  }),
}));
vi.mock("@/lib/foundation/post-performance", () => ({
  readFoundationPostPerformance: vi.fn(async () => ({
    posts: 3,
    live_posts: 2,
    views: 40,
    engaged_views: 12,
    leads: 4,
    last_30_days: { impression: 90, detail_view: 25, whatsapp_click: 5, unique_viewers: 18 },
    top_posts: [],
    sources: [],
    showroom_turns: [],
  })),
}));

import MetricsPage from "./page";

describe("Performance page", () => {
  it("keeps being seen, viewed, tapped and contacted as four separate figures", async () => {
    render(await MetricsPage());
    const journey = screen.getByLabelText("From seen to contacted");
    const steps = [...journey.querySelectorAll("dt")].map((term) => term.textContent);
    expect(steps).toEqual(["Appeared", "Viewed", "Contact taps", "Enquiries received"]);
    const value = (label: string) =>
      within(journey).getByText(label).closest("dt")!.nextElementSibling?.textContent;
    expect(value("Appeared")).toBe("90");
    expect(value("Viewed")).toBe("18");
    expect(value("Contact taps")).toBe("5");
    expect(value("Enquiries received")).toBe("3");
    expect(journey).toHaveTextContent("Pages opened 25 times");
  });

  it("never presents a contact tap as a customer, and links to the inbox", async () => {
    const { container } = render(await MetricsPage());
    expect(container).toHaveTextContent(/It doesn’t mean they called, sent a message or bought/);
    expect(container).not.toHaveTextContent(/enquiry rate/i);
    expect(screen.getByRole("link", { name: "Read 2 new enquiries" })).toHaveAttribute(
      "href",
      "/dashboard/leads"
    );
  });

  it("calls likes likes, because bookmarks stay in the visitor's browser", async () => {
    render(await MetricsPage());
    expect(screen.queryByText("Saves")).toBeNull();
  });

  it("shows all-time views and says how they are counted", async () => {
    render(await MetricsPage());
    expect(screen.getByText("Views").nextElementSibling).toHaveTextContent("40");
    expect(screen.getByText(/Views count each visitor once a day per post/)).toBeInTheDocument();
  });
});
