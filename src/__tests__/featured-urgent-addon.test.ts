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
vi.mock("@/lib/config/env", () => ({
  env: { NEXT_PUBLIC_APP_URL: "http://localhost:3000" },
}));
vi.mock("@/lib/services/payfast", () => ({
  buildPayFastCheckoutUrl: vi.fn().mockReturnValue("https://payfast.co.za/checkout"),
}));
vi.mock("@/lib/services/entitlements", () => ({
  canFeatured: vi.fn().mockReturnValue({ allowed: true }),
  canUrgent: vi.fn().mockReturnValue({ allowed: true }),
}));
vi.mock("@/lib/services/plan-tier", () => ({
  getActivePlanTierForArea: vi.fn().mockResolvedValue("pro"),
}));

import { POST as FeaturedPOST } from "@/app/api/listings/[id]/featured/route";
import { POST as UrgentPOST } from "@/app/api/listings/[id]/urgent/route";

function createRequest(url: string, body?: unknown) {
  return {
    method: "POST",
    json: async () => body ?? {},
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

function mockAdmin(overrides: Record<string, unknown> = {}) {
  const chain = {
    select: vi.fn().mockReturnThis(),
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: null }),
    single: vi.fn().mockResolvedValue({
      data: { id: "payment-1" },
      error: null,
    }),
    insert: vi.fn().mockReturnThis(),
    ...overrides,
  };
  mockCreateAdminClient.mockReturnValue({
    from: vi.fn().mockReturnValue(chain),
  });
  return chain;
}

const UUID = "00000000-0000-0000-0000-000000000001";

describe("POST /api/listings/[id]/featured", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects invalid UUID", async () => {
    mockAuth({ id: "user-1" });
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

  it("returns 404 when listing not found", async () => {
    mockAuth({ id: "user-1" });
    mockAdmin({
      maybeSingle: vi.fn().mockResolvedValue({ data: null }),
    });
    const req = createRequest(`http://localhost:3000/api/listings/${UUID}/featured`);
    const res = await FeaturedPOST(req, { params: Promise.resolve({ id: UUID }) });
    expect(res.status).toBe(404);
  });
});

describe("POST /api/listings/[id]/urgent", () => {
  beforeEach(() => vi.clearAllMocks());

  it("rejects invalid UUID", async () => {
    mockAuth({ id: "user-1" });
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
});
