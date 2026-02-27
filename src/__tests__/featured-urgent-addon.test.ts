import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NextRequest } from "next/server";

const { mockCreateClient, mockCreateAdminClient, mockLogAuditEvent } = vi.hoisted(() => ({
  mockCreateClient: vi.fn(),
  mockCreateAdminClient: vi.fn(),
  mockLogAuditEvent: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({ createClient: mockCreateClient }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mockCreateAdminClient }));
vi.mock("@/lib/services/audit", () => ({ logAuditEvent: mockLogAuditEvent }));
vi.mock("@/lib/utils/logger", () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
// FIX: env is exported as a function, not an object
vi.mock("@/lib/config/env", () => ({
  env: vi.fn((key: string) => {
    const envMap: Record<string, string> = {
      NEXT_PUBLIC_APP_URL: "http://localhost:3000",
      PAYFAST_MERCHANT_ID: "test-merchant-id",
      PAYFAST_MERCHANT_KEY: "test-merchant-key",
      PAYFAST_NOTIFY_URL: "http://localhost:3000/api/webhooks/payfast",
    };
    return envMap[key] ?? "";
  }),
}));
vi.mock("@/lib/services/payfast", () => ({
  buildPayFastCheckoutUrl: vi.fn().mockReturnValue("https://payfast.co.za/checkout"),
}));
vi.mock("@/lib/services/entitlements", () => ({
  canFeatured: vi.fn().mockReturnValue({ allowed: true }),
  canUrgent: vi.fn().mockReturnValue({ allowed: true }),
  canBoost: vi.fn().mockReturnValue({ allowed: true }),
}));
vi.mock("@/lib/services/plan-tier", () => ({
  getActivePlanTierForArea: vi.fn().mockResolvedValue("pro"),
}));
vi.mock("@/lib/constants/pricing", () => ({
  ADDON_PRICES: { boost: 1500, featured: 2500, urgent: 1000 },
  BOOST_DURATION_DAYS: 7,
  FEATURED_DURATION_DAYS: 7,
  URGENT_DURATION_DAYS: 7,
}));

import { POST as FeaturedPOST } from "@/app/api/listings/[id]/featured/route";
import { POST as UrgentPOST } from "@/app/api/listings/[id]/urgent/route";
import { POST as BoostPOST } from "@/app/api/listings/[id]/boost/route";

function createRequest(url: string, body?: unknown) {
  return {
    method: "POST",
    json: async () => body ?? {},
    headers: { get: vi.fn().mockReturnValue(null) },
    nextUrl: new URL(url, "http://localhost:3000"),
  } as unknown as NextRequest;
}

const UUID = "00000000-0000-0000-0000-000000000001";
const USER_ID = "user-1";

function mockAuth(user: { id: string; email?: string } | null) {
  mockCreateClient.mockResolvedValue({
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user },
        error: user ? null : { message: "Not authenticated" },
      }),
    },
  });
}

// FIX: Per-table mock dispatch instead of a single chain for all tables
function mockAdmin(tableOverrides: Record<string, Record<string, unknown>> = {}) {
  const makeChain = (table: string) => ({
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: null }),
    single: vi.fn().mockResolvedValue({ data: { id: "payment-1" }, error: null }),
    insert: vi.fn().mockReturnThis(),
    ...(tableOverrides[table] || {}),
  });
  mockCreateAdminClient.mockReturnValue({
    from: vi.fn((table: string) => makeChain(table)),
  });
}

/** Set up the standard happy-path mocks */
function setupHappyPath(addonField: "featured_until" | "boost_until" | "urgent_until") {
  mockAuth({ id: USER_ID, email: "seller@test.com" });
  mockAdmin({
    seller_profiles: {
      maybeSingle: vi.fn().mockResolvedValue({ data: { id: "sp-1" } }),
    },
    listings: {
      maybeSingle: vi.fn().mockResolvedValue({
        data: {
          id: UUID,
          title: "Test Listing",
          status: "live",
          area: "MZANSI_MARKET",
          seller_id: USER_ID,
          [addonField]: null,
        },
      }),
    },
    payments: {
      single: vi.fn().mockResolvedValue({ data: { id: "payment-1" }, error: null }),
    },
  });
}

// ── Featured ──────────────────────────────────────────────────

describe("POST /api/listings/[id]/featured", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects invalid UUID", async () => {
    mockAuth({ id: USER_ID });
    const req = createRequest("http://localhost:3000/api/listings/bad/featured");
    const res = await FeaturedPOST(req, { params: Promise.resolve({ id: "bad" }) });
    expect(res.status).toBe(400);
  });

  it("rejects unauthenticated requests", async () => {
    mockAuth(null);
    const req = createRequest(`http://localhost:3000/api/listings/${UUID}/featured`);
    const res = await FeaturedPOST(req, { params: Promise.resolve({ id: UUID }) });
    expect(res.status).toBe(401);
  });

  // FIX: This now correctly tests "listing not found" (seller profile present, listing absent)
  it("returns 404 when listing not found", async () => {
    mockAuth({ id: USER_ID });
    mockAdmin({
      seller_profiles: {
        maybeSingle: vi.fn().mockResolvedValue({ data: { id: "sp-1" } }),
      },
      listings: {
        maybeSingle: vi.fn().mockResolvedValue({ data: null }),
      },
    });
    const req = createRequest(`http://localhost:3000/api/listings/${UUID}/featured`);
    const res = await FeaturedPOST(req, { params: Promise.resolve({ id: UUID }) });
    expect(res.status).toBe(404);
    const body = await res.json();
    expect(body.error).toBe("Listing not found");
  });

  it("happy path returns checkout URL", async () => {
    setupHappyPath("featured_until");
    const req = createRequest(`http://localhost:3000/api/listings/${UUID}/featured`);
    const res = await FeaturedPOST(req, { params: Promise.resolve({ id: UUID }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.checkoutUrl).toBe("https://payfast.co.za/checkout");
    expect(body.paymentId).toBe("payment-1");
  });
});

// ── Urgent ────────────────────────────────────────────────────

describe("POST /api/listings/[id]/urgent", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects invalid UUID", async () => {
    mockAuth({ id: USER_ID });
    const req = createRequest("http://localhost:3000/api/listings/bad/urgent");
    const res = await UrgentPOST(req, { params: Promise.resolve({ id: "bad" }) });
    expect(res.status).toBe(400);
  });

  it("rejects unauthenticated requests", async () => {
    mockAuth(null);
    const req = createRequest(`http://localhost:3000/api/listings/${UUID}/urgent`);
    const res = await UrgentPOST(req, { params: Promise.resolve({ id: UUID }) });
    expect(res.status).toBe(401);
  });

  it("happy path returns checkout URL", async () => {
    setupHappyPath("urgent_until");
    const req = createRequest(`http://localhost:3000/api/listings/${UUID}/urgent`);
    const res = await UrgentPOST(req, { params: Promise.resolve({ id: UUID }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.checkoutUrl).toBe("https://payfast.co.za/checkout");
    expect(body.paymentId).toBe("payment-1");
  });
});

// ── Boost (NEW — previously untested) ─────────────────────────

describe("POST /api/listings/[id]/boost", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects invalid UUID", async () => {
    mockAuth({ id: USER_ID });
    const req = createRequest("http://localhost:3000/api/listings/bad/boost");
    const res = await BoostPOST(req, { params: Promise.resolve({ id: "bad" }) });
    expect(res.status).toBe(400);
  });

  it("rejects unauthenticated requests", async () => {
    mockAuth(null);
    const req = createRequest(`http://localhost:3000/api/listings/${UUID}/boost`);
    const res = await BoostPOST(req, { params: Promise.resolve({ id: UUID }) });
    expect(res.status).toBe(401);
  });

  it("happy path returns checkout URL", async () => {
    setupHappyPath("boost_until");
    const req = createRequest(`http://localhost:3000/api/listings/${UUID}/boost`);
    const res = await BoostPOST(req, { params: Promise.resolve({ id: UUID }) });
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.success).toBe(true);
    expect(body.checkoutUrl).toBe("https://payfast.co.za/checkout");
    expect(body.paymentId).toBe("payment-1");
  });
});
