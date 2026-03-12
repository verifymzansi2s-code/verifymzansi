import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ACCOUNT_PROFILE_TABLE, readAccountVerificationStatus } from "@/lib/account/compat";
import {
  getSocialCommentsForTarget,
  getSocialSummaryForTarget,
  notifyFollowersOfComment,
  notifyTargetOwnerOfComment,
  resolveSocialTarget,
} from "@/lib/social";
import { socialCommentCreateSchema, socialTargetSchema } from "@/lib/validations/social";
import { isVerifiedMember } from "@/app/post/_lib/post-access";

export async function GET(request: NextRequest) {
  const searchParams = request.nextUrl.searchParams;
  const parsed = socialTargetSchema.safeParse({
    targetType: searchParams.get("targetType"),
    targetId: searchParams.get("targetId"),
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid request" },
      { status: 400 }
    );
  }

  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  const [summary, comments] = await Promise.all([
    getSocialSummaryForTarget(parsed.data.targetType, parsed.data.targetId, user?.id),
    getSocialCommentsForTarget(parsed.data.targetType, parsed.data.targetId),
  ]);

  return NextResponse.json({ summary, comments });
}

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = socialCommentCreateSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid request" },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from(ACCOUNT_PROFILE_TABLE)
    .select("display_name, account_verification_status")
    .eq("user_id", user.id)
    .maybeSingle();

  if (!profile || !isVerifiedMember(readAccountVerificationStatus(profile))) {
    return NextResponse.json({ error: "Verification required to comment" }, { status: 403 });
  }

  if (!(await resolveSocialTarget(parsed.data.targetType, parsed.data.targetId))) {
    return NextResponse.json({ error: "Target not found" }, { status: 404 });
  }

  const { error } = await admin.from("comments").insert({
    author_id: user.id,
    target_type: parsed.data.targetType,
    target_id: parsed.data.targetId,
    body: parsed.data.body,
  });

  if (error) {
    return NextResponse.json({ error: "Failed to create comment" }, { status: 500 });
  }

  const commenterName = profile.display_name || "A member";
  await Promise.all([
    notifyTargetOwnerOfComment({
      targetType: parsed.data.targetType,
      targetId: parsed.data.targetId,
      commenterId: user.id,
      commenterName,
    }),
    notifyFollowersOfComment({
      targetType: parsed.data.targetType,
      targetId: parsed.data.targetId,
      commenterId: user.id,
      commenterName,
    }),
  ]);

  const [summary, comments] = await Promise.all([
    getSocialSummaryForTarget(parsed.data.targetType, parsed.data.targetId, user.id),
    getSocialCommentsForTarget(parsed.data.targetType, parsed.data.targetId),
  ]);

  return NextResponse.json({ success: true, summary, comments });
}
