import { render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HeroBannerWithData } from "./hero-banner-with-data";

const { createClientSpy, heroBannerSpy } = vi.hoisted(() => ({
  createClientSpy: vi.fn(),
  heroBannerSpy: vi.fn(),
}));

vi.mock("@supabase/supabase-js", () => ({
  createClient: createClientSpy,
}));

vi.mock("./hero-banner", () => ({
  HeroBanner: (props: unknown) => {
    heroBannerSpy(props);
    return <div data-testid="hero-banner" />;
  },
}));

describe("HeroBannerWithData", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = "anon-key-for-tests";
  });

  it("renders empty hero data when a homepage query rejects", async () => {
    createClientSpy.mockReturnValue({
      from: vi.fn().mockReturnValue({
        select: vi.fn().mockReturnThis(),
        eq: vi.fn().mockReturnThis(),
        order: vi.fn().mockReturnThis(),
        limit: vi.fn().mockRejectedValue(new Error("supabase down")),
      }),
    });

    const ui = await HeroBannerWithData();
    render(ui);

    expect(screen.getByTestId("hero-banner")).toBeInTheDocument();
    expect(heroBannerSpy).toHaveBeenCalledWith({
      topBusinesses: [],
      latestListings: [],
      latestPromotions: [],
    });
  });
});
