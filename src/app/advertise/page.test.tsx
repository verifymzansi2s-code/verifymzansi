import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import AdvertisePage from "./page";
import type * as HiddenFeatures from "@/lib/hidden-features";

const switches = vi.hoisted(() => ({ youtubeLine: false }));
vi.mock("@/lib/hidden-features", async (importOriginal) => ({
  ...(await importOriginal<typeof HiddenFeatures>()),
  get SHOW_ADVERTISE_YOUTUBE_LINE() {
    return switches.youtubeLine;
  },
}));

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...props
  }: {
    children: React.ReactNode;
    href: string;
    [key: string]: unknown;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@/components/layout/header", () => ({
  Header: () => <header data-testid="header" />,
}));

vi.mock("@/components/layout/footer", () => ({
  Footer: () => <footer data-testid="footer" />,
}));

vi.mock("@/components/brand", async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  VerificationEmblem: () => null,
}));

vi.mock("@/components/marketing/live-video-showcase", () => ({
  LiveVideoShowcase: () => <div data-testid="example" />,
}));
describe("AdvertisePage", () => {
  beforeEach(() => {
    switches.youtubeLine = false;
  });
  it("keeps the live example and routes different decisions to the right pages", () => {
    const { container } = render(<AdvertisePage />);
    expect(screen.getByTestId("example")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent(
      "Show local customers what you offer."
    );
    for (const [name, href] of Object.entries({
      "Create a post": "/post/create",
      "See pricing": "/pricing",
      "Refunds & cancelling in the Terms": "/terms#refunds",
      "What we check": "/trust-safety#badges",
      "Interviews and proposals": "/contact?topic=organisation_proposal",
    })) {
      expect(screen.getByRole("link", { name })).toHaveAttribute("href", href);
    }
    for (const [id, href] of Object.entries({
      individual: "/pricing#plans",
      "multi-listing": "/pricing/multi-listing",
      programmes: "/sponsors#programmes",
    })) {
      expect(container.querySelector("#" + id + " a")).toHaveAttribute("href", href);
    }
    expect(container.querySelector("table")).toBeNull();
    expect(container.textContent).not.toMatch(/Urgent|Boost|Featured|guaranteed sales/);
  });
  it("makes optional sharing clear without promising exposure", () => {
    render(<AdvertisePage />);
    expect(screen.getByText(/Only with your permission/)).toHaveTextContent("isn’t guaranteed");
    expect(screen.queryByText(/presenter/)).toBeNull();
  });
  it("only mentions interviews on YouTube once enabled", () => {
    switches.youtubeLine = true;
    render(<AdvertisePage />);
    expect(screen.getByText(/our presenter interviews clients/)).toBeInTheDocument();
  });
});
