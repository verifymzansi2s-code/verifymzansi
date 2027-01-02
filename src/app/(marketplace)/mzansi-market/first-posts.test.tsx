import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { MarketGridWithFirstPosts } from "./first-posts";

const { firstPage } = vi.hoisted(() => ({ firstPage: vi.fn() }));
vi.mock("@/lib/foundation/marketplace-server", () => ({ restoredMarketFirstPage: firstPage }));
vi.mock("./grid", () => ({
  MzansiMarketGrid: ({ firstPosts }: { firstPosts?: unknown }) => (
    <output>{JSON.stringify(firstPosts ?? null)}</output>
  ),
}));

async function show(params: Record<string, string | string[] | undefined>) {
  render(await MarketGridWithFirstPosts({ searchParams: Promise.resolve(params) }));
  return JSON.parse(screen.getByRole("status").textContent!) as unknown;
}

describe("MarketGridWithFirstPosts", () => {
  beforeEach(() => {
    firstPage.mockReset().mockResolvedValue({
      rows: [{ id: "a", title: "Chair", description: "Long text" }],
      total: 7,
    });
  });

  it("sends the first posts with the page, without their descriptions", async () => {
    expect(await show({})).toEqual({
      listings: [{ id: "a", title: "Chair", description: null }],
      total: 7,
    });
    expect(firstPage).toHaveBeenCalledWith(24);
  });

  it("sends them to a visitor from a social media link too", async () => {
    expect(await show({ fbclid: "x", utm_source: "facebook" })).not.toBeNull();
  });

  it.each([
    { category: "electronics" },
    { q: "chair" },
    { province: "KwaZulu-Natal" },
    { sort: "price_asc" },
    { page: "2" },
  ])("leaves a chosen filter, order or page to the browser: %o", async (params) => {
    expect(await show(params)).toBeNull();
    expect(firstPage).not.toHaveBeenCalled();
  });

  it("leaves the asking to the browser when the posts did not come in time", async () => {
    firstPage.mockResolvedValue(null);
    expect(await show({})).toBeNull();
  });
});
