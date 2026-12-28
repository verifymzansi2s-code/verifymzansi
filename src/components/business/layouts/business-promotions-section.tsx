"use client";

import { PromotionCard } from "@/components/listings/promotion-card";
import type { BusinessPromotionRecord } from "@/components/business/business-detail-content";
import { useHydrated } from "@/hooks/use-hydrated";
import { getPromotionCategoryDisplayLabel } from "@/lib/utils/promotion-category";
import type { PromotionType } from "@/types/enums";

export function BusinessPromotionsSection({
  promotions,
  logoUrl,
}: {
  promotions: BusinessPromotionRecord[];
  logoUrl: string | null;
}) {
  // Boost/feature flags depend on "now": read the clock only after hydration.
  const isHydrated = useHydrated();
  // eslint-disable-next-line react-hooks/purity -- read the clock only after hydration
  const nowMs = isHydrated ? Date.now() : null;
  const isActiveUntil = (value: string | null | undefined) =>
    nowMs != null && Boolean(value) && new Date(value!).getTime() > nowMs;

  return (
    <div className="col-span-full space-y-3">
      <div className="space-y-1">
        <p className="text-xs font-semibold text-muted-foreground">Active posts</p>
        <h2 className="font-display text-xl font-semibold">Tourism &amp; Events posts</h2>
      </div>
      <div className="grid grid-cols-2 gap-3">
        {promotions.map((promo) => (
          <PromotionCard
            key={promo.id}
            id={promo.id}
            title={promo.title}
            price={promo.price_cents}
            negotiable={promo.price_negotiable}
            imageUrl={promo.videos?.[0] || promo.photos?.[0]}
            posterUrl={promo.video_thumbnail || promo.photos?.[0] || undefined}
            isVideo={Boolean(promo.videos?.[0])}
            categoryLabel={getPromotionCategoryDisplayLabel(promo.category_key, promo.category)}
            province={promo.location_province}
            city={promo.location_city}
            promotionType={promo.promotion_type as PromotionType}
            createdAt={promo.created_at}
            viewCount={promo.view_count ?? undefined}
            boosted={isActiveUntil(promo.boost_until)}
            featured={isActiveUntil(promo.featured_until)}
            endDate={promo.end_date}
            logoUrl={logoUrl}
            focalX={promo.focal_x}
            focalY={promo.focal_y}
            mediaWidth={promo.media_width}
            mediaHeight={promo.media_height}
          />
        ))}
      </div>
    </div>
  );
}
