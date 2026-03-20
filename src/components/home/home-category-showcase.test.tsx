import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { createClient } from "@/lib/supabase/server";
import { HomeCategoryShowcase } from "./home-category-showcase";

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

vi.mock("next/image", () => ({
  default: ({ alt, src }: { alt: string; src: string }) => (
    <div aria-label={alt} data-src={src} data-testid="next-image" />
  ),
}));

vi.mock("@/lib/supabase/server", () => ({
  createClient: vi.fn(),
}));

vi.mock("./auto-scroll-rail", () => ({
  AutoScrollRail: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="auto-scroll-rail">{children}</div>
  ),
}));

function createSupabaseMock(results: unknown[]) {
  const builder = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    order: vi.fn().mockReturnThis(),
    limit: vi.fn(),
  };

  results.forEach((result) => {
    builder.limit.mockResolvedValueOnce(result);
  });

  return {
    from: vi.fn().mockReturnValue(builder),
  };
}

describe("HomeCategoryShowcase", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("renders category cards when live data is available", async () => {
    vi.mocked(createClient).mockResolvedValue(
      createSupabaseMock([
        {
          data: [{ id: "list-1", title: "Laptop", description: "Clean", photos: ["/l.jpg"] }],
          count: 1,
          error: null,
        },
        {
          data: [
            {
              id: "biz-1",
              business_name: "Mandla Mechanics",
              description: "Trusted",
              cover_photo: "/b.jpg",
            },
          ],
          count: 1,
          error: null,
        },
        {
          data: [{ id: "promo-1", title: "Weekend Deal", photos: ["/p.jpg"] }],
          count: 1,
          error: null,
        },
      ]) as never
    );

    const ui = await HomeCategoryShowcase();
    render(ui);

    expect(screen.getByTestId("auto-scroll-rail")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: /Mzansi Market/i })).toHaveAttribute(
      "href",
      "/mzansi-market"
    );
  });

  it("returns null when category data loading fails", async () => {
    vi.mocked(createClient).mockRejectedValue(new Error("supabase down"));

    const ui = await HomeCategoryShowcase();
    expect(ui).toBeNull();
  });
});
