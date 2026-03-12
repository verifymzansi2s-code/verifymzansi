import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { PATCH, DELETE } from "@/app/api/social/comments/[id]/route";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";

vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: vi.fn() }));

describe("social comment ownership routes", () => {
  const mockSupabase = { auth: { getUser: vi.fn() } };
  const mockAdmin = { from: vi.fn() };

  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(createClient).mockResolvedValue(mockSupabase as never);
    vi.mocked(createAdminClient).mockReturnValue(mockAdmin as never);
  });

  it("rejects comment edits from non-owners", async () => {
    mockSupabase.auth.getUser.mockResolvedValue({ data: { user: { id: "user-1" } } });
    mockAdmin.from.mockReturnValue({
      select: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      maybeSingle: vi.fn().mockResolvedValue({
        data: { id: "comment-1", author_id: "user-2" },
      }),
    });

    const response = await PATCH(
      new NextRequest("http://localhost/api/social/comments/comment-1", {
        method: "PATCH",
        body: JSON.stringify({ body: "Updated" }),
      }),
      { params: Promise.resolve({ id: "comment-1" }) }
    );

    expect(response.status).toBe(403);
  });

  it("marks own comments as deleted", async () => {
    mockSupabase.auth.getUser.mockResolvedValue({ data: { user: { id: "user-1" } } });
    const updateEq = vi.fn().mockResolvedValue({ error: null });
    mockAdmin.from.mockImplementation((table: string) => {
      if (table === "comments") {
        return {
          select: vi.fn().mockReturnThis(),
          eq: vi.fn().mockReturnThis(),
          maybeSingle: vi.fn().mockResolvedValue({
            data: { id: "comment-1", author_id: "user-1" },
          }),
          update: vi.fn().mockReturnValue({
            eq: vi.fn().mockReturnValue({
              eq: updateEq,
            }),
          }),
        };
      }
      return null;
    });

    const response = await DELETE(
      new NextRequest("http://localhost/api/social/comments/comment-1", {
        method: "DELETE",
      }),
      { params: Promise.resolve({ id: "comment-1" }) }
    );

    expect(response.status).toBe(200);
    expect(updateEq).toHaveBeenCalled();
  });
});
