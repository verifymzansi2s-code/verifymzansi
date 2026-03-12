import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { PUT } from "@/app/api/social/ratings/route";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveSocialTarget, getSocialSummaryForTarget } from "@/lib/social";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/social", async () => {
  const actual = await vi.importActual("@/lib/social");
  return {
    ...actual,
    resolveSocialTarget: vi.fn(),
    getSocialSummaryForTarget: vi.fn(),
  };
});

describe("social ratings route", () => {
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
      followersCount: 0,
      commentsCount: 0,
      ratingsCount: 1,
      averageRating: 4,
      isFollowing: false,
      myRating: 4,
    });
  });

  it("blocks unverified users from rating", async () => {
    mockSupabase.auth.getUser.mockResolvedValue({ data: { user: { id: "user-1" } } });
    mockAdmin.from.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: { account_verification_status: "pending_review" },
      }),
    });

    const response = await PUT(
      new NextRequest("http://localhost/api/social/ratings", {
        method: "PUT",
        body: JSON.stringify({
          targetType: "listing",
          targetId: "550e8400-e29b-41d4-a716-446655440000",
          score: 4,
        }),
      })
    );

    expect(response.status).toBe(403);
  });

  it("upserts the rating for a verified user", async () => {
    mockSupabase.auth.getUser.mockResolvedValue({ data: { user: { id: "user-1" } } });
    const upsert = vi.fn().mockResolvedValue({ error: null });
    mockAdmin.from.mockImplementation((table: string) => {
      if (table === "account_profiles") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { account_verification_status: "verified" },
          }),
        };
      }
      if (table === "ratings") {
        return { upsert };
      }
      return null;
    });

    const response = await PUT(
      new NextRequest("http://localhost/api/social/ratings", {
        method: "PUT",
        body: JSON.stringify({
          targetType: "listing",
          targetId: "550e8400-e29b-41d4-a716-446655440000",
          score: 4,
        }),
      })
    );

    expect(response.status).toBe(200);
    expect(upsert).toHaveBeenCalledWith(
      expect.objectContaining({ author_id: "user-1", score: 4 }),
      { onConflict: "author_id,target_type,target_id" }
    );
  });
});
