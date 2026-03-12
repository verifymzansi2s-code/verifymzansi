import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { ACCOUNT_PROFILE_TABLE, readAccountVerificationStatus } from "@/lib/account/compat";
import { getSocialSummaryForTarget, resolveSocialTarget } from "@/lib/social";
import { socialRatingSchema } from "@/lib/validations/social";
import { isVerifiedMember } from "@/app/post/_lib/post-access";

export async function PUT(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = socialRatingSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid request" },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const { data: profile } = await admin
    .from(ACCOUNT_PROFILE_TABLE)
    .select("account_verification_status")
    .eq("user_id", user.id)
    .maybeSingle();

  if (!profile || !isVerifiedMember(readAccountVerificationStatus(profile))) {
    return NextResponse.json({ error: "Verification required to rate" }, { status: 403 });
  }

  const target = await resolveSocialTarget(parsed.data.targetType, parsed.data.targetId);
  if (!target) {
    return NextResponse.json({ error: "Target not found" }, { status: 404 });
  }

  const { error } = await admin.from("ratings").upsert(
    {
      author_id: user.id,
      target_type: parsed.data.targetType,
      target_id: parsed.data.targetId,
      score: parsed.data.score,
    },
    { onConflict: "author_id,target_type,target_id" }
  );

  if (error) {
    return NextResponse.json({ error: "Failed to save rating" }, { status: 500 });
  }

  const summary = await getSocialSummaryForTarget(
    parsed.data.targetType,
    parsed.data.targetId,
    user.id
  );
  return NextResponse.json({ success: true, summary });
}
