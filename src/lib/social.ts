import { createAdminClient } from "@/lib/supabase/admin";
import { ACCOUNT_PROFILE_TABLE, readAccountVerificationStatus } from "@/lib/account/compat";
import { computeTrustLevel } from "@/lib/constants/trust-scale";
import { createNotification, createNotifications } from "@/lib/notifications";
import type { AccountVerificationStatus, MarketplaceArea, SocialTargetType } from "@/types/enums";

type TargetRecord = {
  id: string;
  ownerId: string;
  title: string;
  href: string;
  area: MarketplaceArea;
  businessId?: string | null;
};

export type SocialSummary = {
  followersCount: number;
  commentsCount: number;
  ratingsCount: number;
  averageRating: number | null;
  isFollowing: boolean;
  myRating: number | null;
};

export type SocialCounts = Omit<SocialSummary, "isFollowing" | "myRating">;

export type SocialCommentRecord = {
  id: string;
  targetType: SocialTargetType;
  targetId: string;
  body: string;
  status: "live" | "hidden" | "deleted";
  createdAt: string;
  updatedAt: string;
  authorId: string;
  authorName: string;
  authorTrustLevel: number;
  authorVerificationStatus: AccountVerificationStatus | null;
};

const TARGET_AREA_MAP: Record<SocialTargetType, MarketplaceArea> = {
  business: "MZANSI_BUSINESS",
  listing: "MZANSI_MARKET",
  promotion: "PROMOTIONS_EVENTS",
};

export function getTargetArea(targetType: SocialTargetType): MarketplaceArea {
  return TARGET_AREA_MAP[targetType];
}

export function getTargetHref(targetType: SocialTargetType, targetId: string) {
  if (targetType === "business") return `/mzansi-business/${targetId}`;
  if (targetType === "listing") return `/listing/${targetId}`;
  return `/promotion/${targetId}`;
}

export async function resolveSocialTarget(
  targetType: SocialTargetType,
  targetId: string
): Promise<TargetRecord | null> {
  const admin = createAdminClient();

  if (targetType === "listing") {
    const { data } = await admin
      .from("listings")
      .select("id, owner_id, title, status")
      .eq("id", targetId)
      .eq("status", "live")
      .maybeSingle();

    return data
      ? {
          id: data.id,
          ownerId: data.owner_id,
          title: data.title,
          href: getTargetHref(targetType, data.id),
          area: TARGET_AREA_MAP[targetType],
        }
      : null;
  }

  if (targetType === "business") {
    const { data } = await admin
      .from("businesses")
      .select("id, owner_id, business_name, status")
      .eq("id", targetId)
      .eq("status", "live")
      .maybeSingle();

    return data
      ? {
          id: data.id,
          ownerId: data.owner_id,
          title: data.business_name,
          href: getTargetHref(targetType, data.id),
          area: TARGET_AREA_MAP[targetType],
        }
      : null;
  }

  const { data } = await admin
    .from("promotions")
    .select("id, owner_id, title, status, business_id")
    .eq("id", targetId)
    .eq("status", "live")
    .maybeSingle();

  return data
    ? {
        id: data.id,
        ownerId: data.owner_id,
        title: data.title,
        href: getTargetHref(targetType, data.id),
        area: TARGET_AREA_MAP[targetType],
        businessId: data.business_id,
      }
    : null;
}

export async function getSocialCountsMap(
  targets: Array<{ targetType: SocialTargetType; targetId: string }>
): Promise<Map<string, SocialCounts>> {
  const admin = createAdminClient();
  const keySet = new Set(targets.map((target) => `${target.targetType}:${target.targetId}`));
  const targetIds = Array.from(new Set(targets.map((target) => target.targetId)));

  if (targetIds.length === 0) return new Map();

  const [followsResult, commentsResult, ratingsResult] = await Promise.all([
    admin.from("follows").select("target_type, target_id").in("target_id", targetIds),
    admin
      .from("comments")
      .select("target_type, target_id")
      .eq("status", "live")
      .in("target_id", targetIds),
    admin.from("ratings").select("target_type, target_id, score").in("target_id", targetIds),
  ]);

  const counts = new Map<string, SocialCounts>();

  for (const key of keySet) {
    counts.set(key, {
      followersCount: 0,
      commentsCount: 0,
      ratingsCount: 0,
      averageRating: null,
    });
  }

  for (const follow of followsResult.data ?? []) {
    const key = `${follow.target_type}:${follow.target_id}`;
    const current = counts.get(key);
    if (current) current.followersCount += 1;
  }

  for (const comment of commentsResult.data ?? []) {
    const key = `${comment.target_type}:${comment.target_id}`;
    const current = counts.get(key);
    if (current) current.commentsCount += 1;
  }

  const ratingTotals = new Map<string, { count: number; total: number }>();
  for (const rating of ratingsResult.data ?? []) {
    const key = `${rating.target_type}:${rating.target_id}`;
    if (!counts.has(key)) continue;
    const current = ratingTotals.get(key) ?? { count: 0, total: 0 };
    current.count += 1;
    current.total += rating.score ?? 0;
    ratingTotals.set(key, current);
  }

  for (const [key, stats] of ratingTotals.entries()) {
    const current = counts.get(key);
    if (!current) continue;
    current.ratingsCount = stats.count;
    current.averageRating = stats.count > 0 ? Number((stats.total / stats.count).toFixed(1)) : null;
  }

  return counts;
}

export async function getSocialSummaryForTarget(
  targetType: SocialTargetType,
  targetId: string,
  userId?: string | null
): Promise<SocialSummary> {
  const admin = createAdminClient();
  const countsMap = await getSocialCountsMap([{ targetType, targetId }]);
  const counts = countsMap.get(`${targetType}:${targetId}`) ?? {
    followersCount: 0,
    commentsCount: 0,
    ratingsCount: 0,
    averageRating: null,
  };

  let isFollowing = false;
  let myRating: number | null = null;

  if (userId) {
    const [{ data: follow }, { data: rating }] = await Promise.all([
      admin
        .from("follows")
        .select("id")
        .eq("follower_id", userId)
        .eq("target_type", targetType)
        .eq("target_id", targetId)
        .maybeSingle(),
      admin
        .from("ratings")
        .select("score")
        .eq("author_id", userId)
        .eq("target_type", targetType)
        .eq("target_id", targetId)
        .maybeSingle(),
    ]);

    isFollowing = Boolean(follow);
    myRating = rating?.score ?? null;
  }

  return { ...counts, isFollowing, myRating };
}

export async function getSocialCommentsForTarget(
  targetType: SocialTargetType,
  targetId: string
): Promise<SocialCommentRecord[]> {
  const admin = createAdminClient();
  const { data: comments } = await admin
    .from("comments")
    .select("id, author_id, target_type, target_id, body, status, created_at, updated_at")
    .eq("target_type", targetType)
    .eq("target_id", targetId)
    .eq("status", "live")
    .order("created_at", { ascending: false });

  const authorIds = Array.from(new Set((comments ?? []).map((comment) => comment.author_id)));
  const { data: authors } = authorIds.length
    ? await admin
        .from(ACCOUNT_PROFILE_TABLE)
        .select("user_id, display_name, account_verification_status")
        .in("user_id", authorIds)
    : { data: [] };

  const authorMap = new Map(
    (authors ?? []).map((author) => [
      author.user_id,
      {
        name: author.display_name || "Member",
        verificationStatus: readAccountVerificationStatus(author),
        trustLevel: computeTrustLevel(readAccountVerificationStatus(author)),
      },
    ])
  );

  return (comments ?? []).map((comment) => {
    const author = authorMap.get(comment.author_id);
    return {
      id: comment.id,
      targetType: comment.target_type as SocialTargetType,
      targetId: comment.target_id,
      body: comment.body,
      status: comment.status,
      createdAt: comment.created_at,
      updatedAt: comment.updated_at,
      authorId: comment.author_id,
      authorName: author?.name ?? "Member",
      authorTrustLevel: author?.trustLevel ?? 0,
      authorVerificationStatus: author?.verificationStatus ?? null,
    };
  });
}

export async function notifyTargetOwnerOfComment(input: {
  targetType: SocialTargetType;
  targetId: string;
  commenterId: string;
  commenterName: string;
}) {
  const target = await resolveSocialTarget(input.targetType, input.targetId);
  if (!target || target.ownerId === input.commenterId) return false;

  return createNotification({
    userId: target.ownerId,
    type: "info",
    title: `New comment on ${input.targetType}`,
    message: `${input.commenterName} commented on "${target.title}".`,
    href: target.href,
  });
}

export async function notifyFollowersOfComment(input: {
  targetType: SocialTargetType;
  targetId: string;
  commenterId: string;
  commenterName: string;
}) {
  if (input.targetType === "business") return true;

  const target = await resolveSocialTarget(input.targetType, input.targetId);
  if (!target) return false;

  const admin = createAdminClient();
  const { data: followers } = await admin
    .from("follows")
    .select("follower_id")
    .eq("target_type", input.targetType)
    .eq("target_id", input.targetId)
    .neq("follower_id", input.commenterId);

  const uniqueFollowers = Array.from(
    new Set((followers ?? []).map((follower) => follower.follower_id).filter(Boolean))
  ).filter((followerId) => followerId !== target.ownerId);

  if (uniqueFollowers.length === 0) return true;

  return createNotifications(
    uniqueFollowers.map((userId) => ({
      userId,
      type: "info" as const,
      title: "New discussion on a post you follow",
      message: `${input.commenterName} commented on "${target.title}".`,
      href: target.href,
    }))
  );
}

export async function notifyBusinessFollowersOfPublishedContent(input: {
  businessId: string;
  contentType: "business" | "promotion";
  contentTitle: string;
  actorId: string;
  href?: string;
}) {
  const admin = createAdminClient();
  const href = input.href ?? `/mzansi-business/${input.businessId}`;
  const { data: followers } = await admin
    .from("follows")
    .select("follower_id")
    .eq("target_type", "business")
    .eq("target_id", input.businessId)
    .neq("follower_id", input.actorId);

  const uniqueFollowers = Array.from(
    new Set((followers ?? []).map((follower) => follower.follower_id).filter(Boolean))
  );

  if (uniqueFollowers.length === 0) return true;

  const title =
    input.contentType === "promotion"
      ? "New promotion from a business you follow"
      : "Business profile updated";

  return createNotifications(
    uniqueFollowers.map((userId) => ({
      userId,
      type: "info" as const,
      title,
      message: input.contentTitle,
      href,
    }))
  );
}
