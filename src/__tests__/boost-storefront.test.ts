import { describe, it, expect, vi, beforeEach } from "vitest";
import type { NextRequest } from "next/server";

const { mockCreateClient, mockCreateAdminClient, mockFrom: _mockFrom, mockLogAuditEvent } =
  vi.hoisted(() => ({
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
  env: { NEXT_PUBLIC_APP_URL: "http://localhost:3000" },
}));
vi.mock("@/lib/services/payfast", () => ({
  buildPayFastCheckoutUrl: vi.fn().mockReturnValue("https://payfast.co.za/checkout"),
}));
vi.mock("@/lib/services/entitlements", () => ({
  canBoost: vi.fn().mockResolvedValue(true),
}));
vi.mock("@/lib/services/plan-tier", () => ({
  getActivePlanTierForArea: vi.fn().mockResolvedValue("growth"),
}));

import { POST } from "@/app/api/storefronts/[id]/boost/route";

function createRequest(url: string, body?: unknown) {
  return {
    method: "POST",
    json: async () => body ?? {},
    headers: { get: vi.fn().mockReturnValue(null) },
    nextUrl: new URL(url, "http://localhost:3000"),
  } as unknown as NextRequest;
}

function mockAuth(user: { id: string; app_metadata?: Record<string, unknown> } | null) {
  mockCreateClient.mockResolvedValue({
    auth: {
      getUser: vi.fn().mockResolvedValue({
        data: { user },
        error: user ? null : { message: "Not authenticated" },
      }),
    },
  });
}

describe("POST /api/storefronts/[id]/boost", () => {
  beforeEach(() => vi.clearAllMocks());

  it("should reject invalid UUID", async () => {
    mockAuth({ id: "user-1" });
    const req = createRequest("http://localhost:3000/api/storefronts/not-a-uuid/boost");
    const res = await POST(req, { params: Promise.resolve({ id: "not-a-uuid" }) });
    expect(res.status).toBe(400);
    const body = await res.json();
    expect(body.error).toContain("Invalid");
  });

  it("should reject unauthenticated requests", async () => {
    mockAuth(null);
    const uuid = "00000000-0000-0000-0000-000000000001";
    const req = createRequest(`http://localhost:3000/api/storefronts/${uuid}/boost`);
    const res = await POST(req, { params: Promise.resolve({ id: uuid }) });
    expect(res.status).toBe(401);
  });
});
