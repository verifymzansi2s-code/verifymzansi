import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NextRequest } from "next/server";

const { mockCreateClient, mockCreateAdminClient, mockFrom, mockLogAuditEvent } = vi.hoisted(() => ({
  mockCreateClient: vi.fn(),
  mockCreateAdminClient: vi.fn(),
  mockFrom: vi.fn(),
  mockLogAuditEvent: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({ createClient: mockCreateClient }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: mockCreateAdminClient }));
vi.mock("@/lib/services/audit", () => ({ logAuditEvent: mockLogAuditEvent }));
vi.mock("@/lib/utils/logger", () => ({
  createLogger: () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() }),
}));
vi.mock("@/lib/config/env", () => ({
  env: vi.fn((key: string) => {
    const vars: Record<string, string> = {
      NEXT_PUBLIC_APP_URL: "http://localhost:3000",
      PAYFAST_MERCHANT_ID: "m1",
      PAYFAST_MERCHANT_KEY: "k1",
      PAYFAST_NOTIFY_URL: "http://localhost:3000/api/webhooks/payfast",
    };
    return vars[key] ?? "";
  }),
}));
vi.mock("@/lib/services/payfast", () => ({
  buildPayFastCheckoutUrl: vi.fn().mockReturnValue("https://payfast.co.za/checkout"),
}));
vi.mock("@/lib/services/entitlements", () => ({
  canBoost: vi.fn().mockReturnValue({ allowed: true }),
}));
vi.mock("@/lib/services/plan-tier", () => ({
  getActivePlanTierForArea: vi.fn().mockResolvedValue("growth"),
}));

import { POST } from "@/app/api/business-ads/[id]/boost/route";

function createRequest(url: string): NextRequest {
  return {
    method: "POST",
    json: async () => ({}),
    headers: { get: vi.fn().mockReturnValue(null) },
    nextUrl: new URL(url, "http://localhost:3000"),
  } as unknown as NextRequest;
}

function mockAuth(user: { id: string } | null) {
  mockCreateClient.mockResolvedValue({
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user },
        error: user ? null : { message: "Not authenticated" },
      }),
    },
  });
}

function mockAdminDb(
  overrides: {
    seller?: { id: string } | null;
    business?: {
      id: string;
      business_name: string;
      status: string;
      seller_id: string;
      boost_until: string | null;
    } | null;
    paymentId?: string;
  } = {}
) {
  const { seller = { id: "s1" }, business = null, paymentId = "pay-1" } = overrides;

  const chainSelect = vi.fn().mockReturnThis();
  const chainEq = vi.fn().mockReturnThis();
  const chainMaybeSingle = vi.fn();
  const chainInsert = vi.fn().mockReturnThis();
  const chainSingle = vi.fn();

  let callCount = 0;
  mockFrom.mockImplementation(() => {
    callCount++;
    if (callCount === 1) {
      // seller_profiles
      chainMaybeSingle.mockResolvedValueOnce({ data: seller, error: null });
    } else if (callCount === 2) {
      // business_profiles
      chainMaybeSingle.mockResolvedValueOnce({ data: business, error: null });
    }
    return { select: chainSelect, eq: chainEq, maybeSingle: chainMaybeSingle, insert: chainInsert };
  });

  chainSelect.mockReturnValue({ eq: chainEq });
  chainEq.mockReturnValue({
    eq: chainEq,
    maybeSingle: chainMaybeSingle,
    select: chainSelect,
    single: chainSingle,
  });
  chainInsert.mockReturnValue({ select: () => ({ single: chainSingle }) });
  chainSingle.mockResolvedValue({ data: { id: paymentId }, error: null });

  mockCreateAdminClient.mockReturnValue({ from: mockFrom });
}

const VALID_UUID = "00000000-0000-0000-0000-000000000001";

describe("POST /api/business-ads/[id]/boost", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects invalid UUID", async () => {
    mockAuth({ id: "user-1" });
    const req = createRequest("http://localhost:3000/api/business-ads/not-a-uuid/boost");
    const res = await POST(req, { params: Promise.resolve({ id: "not-a-uuid" }) });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("Invalid");
  });

  it("rejects unauthenticated requests", async () => {
    mockAuth(null);
    const req = createRequest(`http://localhost:3000/api/business-ads/${VALID_UUID}/boost`);
    const res = await POST(req, { params: Promise.resolve({ id: VALID_UUID }) });
    expect(res.status).toBe(401);
  });

  it("returns 404 when seller profile not found", async () => {
    mockAuth({ id: "user-1" });
    mockAdminDb({ seller: null });
    const req = createRequest(`http://localhost:3000/api/business-ads/${VALID_UUID}/boost`);
    const res = await POST(req, { params: Promise.resolve({ id: VALID_UUID }) });
    expect(res.status).toBe(404);
  });
});
