/**
 * Regression tests for addon checkout button redirect behavior.
 *
 * Root cause of incident: all three addon buttons used Next.js
 * `router.push(checkoutUrl)` to redirect to external PayFast URLs.
 * `router.push()` cannot navigate to external URLs — it treats them
 * as client-side routes, causing a 404.
 *
 * The fix: use `window.location.href = checkoutUrl` instead.
 *
 * These tests verify the correct redirect mechanism is used for each button.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";

// ── Mock next/navigation ───────────────────────────────────────
const mockRouterPush = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockRouterPush }),
}));

// ── Mock toast ─────────────────────────────────────────────────
const mockToast = vi.fn();
vi.mock("@/hooks/use-toast", () => ({
  useToast: () => ({ toast: mockToast }),
}));

// ── Import components under test ───────────────────────────────
import { FeaturedButton } from "@/components/listings/featured-button";
import { BoostButton } from "@/components/listings/boost-button";
import { UrgentButton } from "@/components/listings/urgent-button";

// ── Helpers ────────────────────────────────────────────────────

const LISTING_ID = "00000000-0000-0000-0000-000000000001";
const EXTERNAL_CHECKOUT_URL = "https://sandbox.payfast.co.za/eng/process?merchant_id=123&amount=25.00";

let originalLocationHref: string;

beforeEach(() => {
  vi.clearAllMocks();
  originalLocationHref = window.location.href;

  // Mock window.location.href setter
  Object.defineProperty(window, "location", {
    writable: true,
    value: { ...window.location, href: originalLocationHref },
  });

  // Reset fetch mock
  global.fetch = vi.fn();
});

afterEach(() => {
  // Restore window.location
  Object.defineProperty(window, "location", {
    writable: true,
    value: { href: originalLocationHref },
  });
});

function mockFetchSuccess() {
  (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
    ok: true,
    json: async () => ({
      success: true,
      checkoutUrl: EXTERNAL_CHECKOUT_URL,
      paymentId: "pay-001",
    }),
  });
}

function mockFetchError(errorMessage: string) {
  (global.fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
    ok: false,
    json: async () => ({ error: errorMessage }),
  });
}

// ── Featured Button ────────────────────────────────────────────

describe("FeaturedButton redirect", () => {
  it("uses window.location.href (not router.push) on successful checkout", async () => {
    mockFetchSuccess();

    render(
      <FeaturedButton listingId={LISTING_ID} isFeatured={false} canFeature={true} />
    );

    const button = screen.getByTitle(/Feature this listing/i);
    fireEvent.click(button);

    await waitFor(() => {
      expect(window.location.href).toBe(EXTERNAL_CHECKOUT_URL);
    });

    // REGRESSION: must NOT use router.push for external URLs
    expect(mockRouterPush).not.toHaveBeenCalled();
  });

  it("shows toast on API error instead of redirecting", async () => {
    mockFetchError("Featured is only available on the Pro plan.");

    render(
      <FeaturedButton listingId={LISTING_ID} isFeatured={false} canFeature={true} />
    );

    const button = screen.getByTitle(/Feature this listing/i);
    fireEvent.click(button);

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ variant: "destructive" })
      );
    });

    expect(mockRouterPush).not.toHaveBeenCalled();
  });
});

// ── Boost Button ───────────────────────────────────────────────

describe("BoostButton redirect", () => {
  it("uses window.location.href (not router.push) on successful checkout", async () => {
    mockFetchSuccess();

    render(
      <BoostButton listingId={LISTING_ID} isBoosted={false} canBoost={true} />
    );

    const button = screen.getByTitle(/Boost this listing/i);
    fireEvent.click(button);

    await waitFor(() => {
      expect(window.location.href).toBe(EXTERNAL_CHECKOUT_URL);
    });

    // REGRESSION: must NOT use router.push for external URLs
    expect(mockRouterPush).not.toHaveBeenCalled();
  });

  it("shows toast on API error instead of redirecting", async () => {
    mockFetchError("Boost is not available on your plan.");

    render(
      <BoostButton listingId={LISTING_ID} isBoosted={false} canBoost={true} />
    );

    const button = screen.getByTitle(/Boost this listing/i);
    fireEvent.click(button);

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ variant: "destructive" })
      );
    });

    expect(mockRouterPush).not.toHaveBeenCalled();
  });
});

// ── Urgent Button ──────────────────────────────────────────────

describe("UrgentButton redirect", () => {
  it("uses window.location.href (not router.push) on successful checkout", async () => {
    mockFetchSuccess();

    render(
      <UrgentButton listingId={LISTING_ID} isUrgent={false} canMarkUrgent={true} />
    );

    const button = screen.getByTitle(/Mark as urgent/i);
    fireEvent.click(button);

    await waitFor(() => {
      expect(window.location.href).toBe(EXTERNAL_CHECKOUT_URL);
    });

    // REGRESSION: must NOT use router.push for external URLs
    expect(mockRouterPush).not.toHaveBeenCalled();
  });

  it("shows toast on API error instead of redirecting", async () => {
    mockFetchError("Urgent is only available on the Pro plan.");

    render(
      <UrgentButton listingId={LISTING_ID} isUrgent={false} canMarkUrgent={true} />
    );

    const button = screen.getByTitle(/Mark as urgent/i);
    fireEvent.click(button);

    await waitFor(() => {
      expect(mockToast).toHaveBeenCalledWith(
        expect.objectContaining({ variant: "destructive" })
      );
    });

    expect(mockRouterPush).not.toHaveBeenCalled();
  });
});
