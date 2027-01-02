import { beforeEach, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { useMarketplaceStore } from "@/stores";
import { MzansiMarketGrid, type FirstMarketPosts } from "./grid";
import { MarketplaceUrlFilterSync } from "./url-filter-sync";

const { fetchMock, router, address } = vi.hoisted(() => ({
  fetchMock: vi.fn(),
  router: { replace: vi.fn() },
  address: new URLSearchParams(),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/mzansi-market",
  useSearchParams: () => address,
}));

beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock.mockReset());
  // What Mzansi Business leaves behind in the shared filter store.
  useMarketplaceStore.getState().hydrateFilters("MZANSI_BUSINESS", { province: "Limpopo" });
});

it("shows the sent posts, not Limpopo's, after a province was chosen in Mzansi Business", async () => {
  const firstPosts = {
    listings: [{ id: "first-1", title: "Oak chair", price_cents: 5000, attributes: {} }],
    total: 1,
  } as unknown as FirstMarketPosts;
  render(
    <>
      <MarketplaceUrlFilterSync />
      <MzansiMarketGrid firstPosts={firstPosts} />
    </>
  );
  await waitFor(() =>
    expect(screen.getByTestId("mzansi-market-grid-ready")).toHaveTextContent("Oak chair")
  );
  await new Promise((resolve) => setTimeout(resolve, 350));
  expect(fetchMock).not.toHaveBeenCalled();
});
