import { NextResponse, type NextRequest } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { socialTargetSchema } from "@/lib/validations/social";
import { getSocialSummaryForTarget, resolveSocialTarget } from "@/lib/social";

export async function POST(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = socialTargetSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid request" },
      { status: 400 }
    );
  }

  const target = await resolveSocialTarget(parsed.data.targetType, parsed.data.targetId);
  if (!target) {
    return NextResponse.json({ error: "Target not found" }, { status: 404 });
  }

  const admin = createAdminClient();
  const { error } = await admin.from("follows").upsert(
    {
      follower_id: user.id,
      target_type: parsed.data.targetType,
      target_id: parsed.data.targetId,
    },
    { onConflict: "follower_id,target_type,target_id", ignoreDuplicates: true }
  );

  if (error) {
    return NextResponse.json({ error: "Failed to follow target" }, { status: 500 });
  }

  const summary = await getSocialSummaryForTarget(
    parsed.data.targetType,
    parsed.data.targetId,
    user.id
  );
  return NextResponse.json({ success: true, summary });
}

export async function DELETE(request: NextRequest) {
  const supabase = await createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();

  if (!user) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const body = await request.json().catch(() => null);
  const parsed = socialTargetSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid request" },
      { status: 400 }
    );
  }

  const admin = createAdminClient();
  const { error } = await admin
    .from("follows")
    .delete()
    .eq("follower_id", user.id)
    .eq("target_type", parsed.data.targetType)
    .eq("target_id", parsed.data.targetId);

  if (error) {
    return NextResponse.json({ error: "Failed to unfollow target" }, { status: 500 });
  }

  const summary = await getSocialSummaryForTarget(
    parsed.data.targetType,
    parsed.data.targetId,
    user.id
  );
  return NextResponse.json({ success: true, summary });
}
