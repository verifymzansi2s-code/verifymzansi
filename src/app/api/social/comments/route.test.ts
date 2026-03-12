import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { POST } from "@/app/api/social/comments/route";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getSocialCommentsForTarget,
  getSocialSummaryForTarget,
  notifyFollowersOfComment,
  notifyTargetOwnerOfComment,
  resolveSocialTarget,
} from "@/lib/social";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));
vi.mock("@/lib/social", async () => {
  const actual = await vi.importActual("@/lib/social");
  return {
    ...actual,
    getSocialCommentsForTarget: vi.fn(),
    getSocialSummaryForTarget: vi.fn(),
    notifyFollowersOfComment: vi.fn(),
    notifyTargetOwnerOfComment: vi.fn(),
    resolveSocialTarget: vi.fn(),
  };
});

describe("social comments route", () => {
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
      followersCount: 1,
      commentsCount: 1,
      ratingsCount: 0,
      averageRating: null,
      isFollowing: false,
      myRating: null,
    });
    vi.mocked(getSocialCommentsForTarget).mockResolvedValue([
      {
        id: "comment-1",
        targetType: "listing",
        targetId: "target-1",
        body: "Looks good",
        status: "live",
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        authorId: "user-1",
        authorName: "Nomsa",
        authorTrustLevel: 3,
        authorVerificationStatus: "verified",
      },
    ]);
  });

  it("creates comments for verified users and notifies interested parties", async () => {
    mockSupabase.auth.getUser.mockResolvedValue({ data: { user: { id: "user-1" } } });
    const insert = vi.fn().mockResolvedValue({ error: null });
    mockAdmin.from.mockImplementation((table: string) => {
      if (table === "account_profiles") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: {
              display_name: "Nomsa",
              account_verification_status: "verified",
            },
          }),
        };
      }
      if (table === "comments") {
        return { insert };
      }
      return null;
    });

    const response = await POST(
      new NextRequest("http://localhost/api/social/comments", {
        method: "POST",
        body: JSON.stringify({
          targetType: "listing",
          targetId: "550e8400-e29b-41d4-a716-446655440000",
          body: "Looks good",
        }),
      })
    );

    expect(response.status).toBe(200);
    expect(insert).toHaveBeenCalled();
    expect(notifyTargetOwnerOfComment).toHaveBeenCalled();
    expect(notifyFollowersOfComment).toHaveBeenCalled();
  });
});
