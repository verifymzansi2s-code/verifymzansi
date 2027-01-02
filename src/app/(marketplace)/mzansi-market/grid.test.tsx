import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, waitFor } from "@testing-library/react";
import { MzansiMarketGrid } from "./grid";
import { DEFAULT_MARKET_SORT } from "@/lib/utils/marketplace-query";

const { useMarketplaceStoreMock, fetchMock } = vi.hoisted(() => ({
  useMarketplaceStoreMock: vi.fn(),
  fetchMock: vi.fn(),
}));

vi.mock("@/stores", () => ({
  useMarketplaceStore: Object.assign(useMarketplaceStoreMock, {
    getState: useMarketplaceStoreMock,
  }),
}));

vi.mock("@/components/listings/listing-skeleton", () => ({
  ListingGridSkeleton: () => <div data-testid="listing-skeleton" />,
}));

describe("MzansiMarketGrid", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal("fetch", fetchMock);
    useMarketplaceStoreMock.mockReturnValue({
      filters: {
        category: undefined,
        province: undefined,
        city: undefined,
        priceMin: undefined,
        priceMax: undefined,
        condition: undefined,
        sort: DEFAULT_MARKET_SORT,
        query: undefined,
        attributes: {},
      },
      page: 1,
      setPage: vi.fn(),
      resetFilters: vi.fn(),
    });
  });

  it("renders a schema outage message for PGRST205", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    fetchMock.mockResolvedValue({
      ok: false,
      status: 503,
      json: async () => ({
        error: "Marketplace temporarily unavailable",
        code: "PGRST205",
        detail: "The marketplace database schema is not available yet. Please retry in a moment.",
      }),
    });

    render(<MzansiMarketGrid />);

    await waitFor(() => {
      expect(screen.getByText("Marketplace temporarily unavailable")).toBeInTheDocument();
    });

    expect(
      screen.getByText(
        "The marketplace database schema is not available yet. Please retry in a moment."
      )
    ).toBeInTheDocument();
    expect(screen.getByText("Retry")).toBeInTheDocument();
    expect(screen.getByText("PGRST205")).toBeInTheDocument();
    expect(errorSpy).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalled();

    errorSpy.mockRestore();
    warnSpy.mockRestore();
  });

  it("shows the first answer when a filter is chosen and taken back while it loads", async () => {
    const base = useMarketplaceStoreMock();
    const withCity = (city?: string) => ({ ...base, filters: { ...base.filters, city } });
    let answer = (_: unknown) => {};
    fetchMock.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    const view = render(<MzansiMarketGrid />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));

    useMarketplaceStoreMock.mockReturnValue(withCity("Durban"));
    view.rerender(<MzansiMarketGrid />);
    useMarketplaceStoreMock.mockReturnValue(withCity());
    view.rerender(<MzansiMarketGrid />);
    answer({ ok: true, status: 200, json: async () => ({ listings: [], sellers: [], total: 0 }) });

    expect(await screen.findByText("No listings yet")).toBeInTheDocument();
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  describe("with the first posts in the page", () => {
    const row = {
      id: "first-1",
      title: "Oak chair",
      description: null,
      price_cents: 5000,
      price_negotiable: false,
      location_province: "Gauteng",
      location_city: "Johannesburg",
      category: "electronics",
      condition: null,
      attributes: {},
      created_at: "2026-04-07T00:00:00.000Z",
      photos: [],
      videos: [],
      video_thumbnail: null,
      logo_url: null,
      boost_until: null,
      featured: false,
      seller: null,
      focal_x: null,
      focal_y: null,
      media_width: null,
      media_height: null,
    };
    const answer = { ok: true, status: 200, json: async () => ({ listings: [], total: 0 }) };

    it("shows them at once and does not ask again", async () => {
      render(<MzansiMarketGrid firstPosts={{ listings: [row], total: 1 }} />);
      expect(screen.getByTestId("mzansi-market-grid-ready")).toHaveTextContent("Oak chair");
      await new Promise((resolve) => setTimeout(resolve, 350));
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it("asks when a filter is chosen afterwards", async () => {
      fetchMock.mockResolvedValue(answer);
      const base = useMarketplaceStoreMock();
      const first = { listings: [row], total: 1 };
      const view = render(<MzansiMarketGrid firstPosts={first} />);
      useMarketplaceStoreMock.mockReturnValue({
        ...base,
        filters: { ...base.filters, city: "Durban" },
      });
      view.rerender(<MzansiMarketGrid firstPosts={first} />);
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
      expect(fetchMock.mock.calls[0]![0]).toContain("city=Durban");
      expect(await screen.findByText("No listings match your filters")).toBeInTheDocument();
    });

    it("does not show them while another filter is still chosen", async () => {
      fetchMock.mockResolvedValue(answer);
      const base = useMarketplaceStoreMock();
      useMarketplaceStoreMock.mockReturnValue({
        ...base,
        filters: { ...base.filters, province: "Limpopo" },
      });
      render(<MzansiMarketGrid firstPosts={{ listings: [row], total: 1 }} />);
      expect(screen.queryByText("Oak chair")).not.toBeInTheDocument();
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    });

    it("asks afresh when the browser's back button brings the same answer back", async () => {
      fetchMock.mockResolvedValue(answer);
      const first = { listings: [row], total: 1 };
      render(<MzansiMarketGrid firstPosts={first} />).unmount();
      render(<MzansiMarketGrid firstPosts={first} />);
      await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    });
  });

  it("keeps the normal empty state when query succeeds with no rows", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        listings: [],
        sellers: [],
        total: 0,
        page: 1,
        limit: 24,
      }),
    });

    render(<MzansiMarketGrid />);

    await waitFor(() => {
      expect(screen.getByText("No listings yet")).toBeInTheDocument();
    });

    expect(
      screen.getByText("Be the first ID-reviewed seller to post on Mzansi Market.")
    ).toBeInTheDocument();
  });
});
