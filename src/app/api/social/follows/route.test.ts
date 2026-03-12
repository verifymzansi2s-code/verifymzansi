import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST, DELETE } from "@/app/api/social/follows/route";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSocialSummaryForTarget, resolveSocialTarget } from "@/lib/social";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/social", async () => {
  const actual = await vi.importActual("@/lib/social");
  return {
    ...actual,
    getSocialSummaryForTarget: vi.fn(),
    resolveSocialTarget: vi.fn(),
  };
});

describe("social follows route", () => {
  const mockSupabase = { auth: { getUser: vi.fn() } };
  const mockAdmin = { from: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(createClient).mockResolvedValue(mockSupabase as never);
    vi.mocked(createAdminClient).mockReturnValue(mockAdmin as never);
    vi.mocked(resolveSocialTarget).mockResolvedValue({
      id: "target-1",
      ownerId: "owner-1",
      title: "Target",
      href: "/listing/target-1",
      area: "MZANSI_MARKET",
    } as never);
    vi.mocked(getSocialSummaryForTarget).mockResolvedValue({
      followersCount: 2,
      commentsCount: 3,
      ratingsCount: 1,
      averageRating: 5,
      isFollowing: true,
      myRating: null,
    });
  });

  it("returns 401 for anonymous follow attempts", async () => {
    mockSupabase.auth.getUser.mockResolvedValue({ data: { user: null } });

    const response = await POST(
      new NextRequest("http://localhost/api/social/follows", {
        method: "POST",
        body: JSON.stringify({
          targetType: "listing",
          targetId: "550e8400-e29b-41d4-a716-446655440000",
        }),
      })
    );

    expect(response.status).toBe(401);
  });

  it("follows and unfollows a target", async () => {
    mockSupabase.auth.getUser.mockResolvedValue({ data: { user: { id: "user-1" } } });
    const upsert = vi.fn().mockResolvedValue({ error: null });
    const delEq = vi.fn().mockResolvedValue({ error: null });
    const deleteChain = {
      eq: vi.fn().mockReturnValue({ eq: vi.fn().mockReturnValue({ eq: delEq }) }),
    };
    mockAdmin.from.mockImplementation((table: string) => {
      if (table === "follows") {
        return {
          upsert,
          delete: vi.fn().mockReturnValue(deleteChain),
        };
      }
      return null;
    });

    const followResponse = await POST(
      new NextRequest("http://localhost/api/social/follows", {
        method: "POST",
        body: JSON.stringify({
          targetType: "listing",
          targetId: "550e8400-e29b-41d4-a716-446655440000",
        }),
      })
    );
    expect(followResponse.status).toBe(200);
    expect(upsert).toHaveBeenCalled();

    const unfollowResponse = await DELETE(
      new NextRequest("http://localhost/api/social/follows", {
        method: "DELETE",
        body: JSON.stringify({
          targetType: "listing",
          targetId: "550e8400-e29b-41d4-a716-446655440000",
        }),
      })
    );
    expect(unfollowResponse.status).toBe(200);
    expect(delEq).toHaveBeenCalled();
  });
});
