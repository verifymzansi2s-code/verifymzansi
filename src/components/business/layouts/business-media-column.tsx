"use client";

import { useCallback, useMemo, useRef, useState } from "react";
import Image from "next/image";
import { ChevronLeft, ChevronRight, Maximize2, Play, Store } from "lucide-react";
import { VideoViewTracker } from "@/components/ui/video-view-tracker";
import { MediaLightbox } from "@/components/ui/media-lightbox-lazy";
import { ProfileVideoPlayer } from "@/components/ui/profile-video-player";
import { SideMediaArrows } from "@/components/shared/side-media-arrows";
import {
  CaptionPlace,
  POST_MEDIA_FIRST_SCREEN_HEIGHT,
  useMediaPlaying,
} from "@/components/listings/poster-caption";
import type { BusinessDetailRecord } from "@/components/business/business-detail-content";
import { useHorizontalSwipeNavigation } from "@/hooks/use-horizontal-swipe-navigation";
import type { BusinessProfileFamily } from "@/lib/presentation/profile-variants";
import { leaveFullscreen } from "@/lib/utils/fullscreen";
import { normalizeMediaUrl, normalizeVideoUrl } from "@/lib/utils/media-url";
import { cn } from "@/lib/utils";

interface BusinessHeroMediaItem {
  kind: "video" | "photo";
  key: string;
  url: string;
  poster?: string;
  label: string;
}

export function BusinessMediaColumn({
  family,
  business,
  galleryPhotos,
  layoutMode,
}: {
  family: BusinessProfileFamily;
  business: BusinessDetailRecord;
  galleryPhotos: string[];
  layoutMode: "public" | "review";
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  // Full screen shows this whole frame, arrows included, not the video alone.
  const mediaFrameRef = useRef<HTMLDivElement>(null);
  const heroMediaItems = useMemo<BusinessHeroMediaItem[]>(() => {
    const items: BusinessHeroMediaItem[] = [];
    const normalizedPoster =
      business.video_thumbnail || business.cover_photo
        ? normalizeMediaUrl((business.video_thumbnail || business.cover_photo)!)
        : undefined;

    if (business.cover_video) {
      items.push({
        kind: "video",
        key: "video",
        url: normalizeVideoUrl(business.cover_video),
        poster: normalizedPoster,
        label: "profile video",
      });
    }

    if (business.cover_photo) {
      items.push({
        kind: "photo",
        key: `cover:${business.cover_photo}`,
        url: normalizeMediaUrl(business.cover_photo),
        label: "cover photo",
      });
    }

    galleryPhotos.forEach((photo, index) => {
      const normalizedPhoto = normalizeMediaUrl(photo);
      if (items.some((item) => item.kind === "photo" && item.url === normalizedPhoto)) {
        return;
      }

      items.push({
        kind: "photo",
        key: `gallery:${normalizedPhoto}:${index}`,
        url: normalizedPhoto,
        label: `photo ${index + 1}`,
      });
    });

    return items;
  }, [business.cover_photo, business.cover_video, business.video_thumbnail, galleryPhotos]);
  const lightboxItems = useMemo(
    () =>
      heroMediaItems
        .filter((item) => item.kind === "photo")
        .map((item) => ({ url: item.url, kind: "photo" as const })),
    [heroMediaItems]
  );
  const [activeMediaIndex, setActiveMediaIndex] = useState(0);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const [lightboxStart, setLightboxStart] = useState(0);
  const wasPlayingRef = useRef(false);
  const activeMedia = heroMediaItems[activeMediaIndex] ?? null;
  const canPrevious = activeMediaIndex > 0;
  const canNext = activeMediaIndex < heroMediaItems.length - 1;
  const media = useMediaPlaying(activeMedia?.key ?? "");
  const isVideo = activeMedia?.kind === "video";
  // The showroom card's place: the town, else the province.
  const captionPlace = business.location_city || business.location_province;
  const goToPreviousMedia = useCallback(() => {
    setActiveMediaIndex((current) => Math.max(current - 1, 0));
  }, []);
  const goToNextMedia = useCallback(() => {
    setActiveMediaIndex((current) => Math.min(current + 1, heroMediaItems.length - 1));
  }, [heroMediaItems.length]);
  const swipeHandlers = useHorizontalSwipeNavigation({
    canPrevious,
    canNext,
    onPrevious: goToPreviousMedia,
    onNext: goToNextMedia,
  });

  const columnWidthClass =
    family === "professional"
      ? `mx-auto w-full max-w-[300px] sm:max-w-[320px] ${
          layoutMode === "review" ? "2xl:max-w-none" : "lg:max-w-none"
        }`
      : family === "tourism"
        ? `mx-auto w-full max-w-[310px] sm:max-w-[330px] ${
            layoutMode === "review" ? "2xl:max-w-none" : "lg:max-w-none"
          }`
        : `mx-auto w-full max-w-[290px] sm:max-w-[310px] ${
            layoutMode === "review" ? "2xl:max-w-none" : "lg:max-w-none"
          }`;

  function openLightbox(idx: number) {
    leaveFullscreen();
    const video = videoRef.current;
    wasPlayingRef.current = video ? !video.paused : false;
    setLightboxStart(idx);
    setLightboxOpen(true);
    video?.pause();
  }

  function closeLightbox() {
    setLightboxOpen(false);
    if (videoRef.current && wasPlayingRef.current) {
      videoRef.current.play().catch(() => {});
    }
  }

  function openActivePhotoInLightbox() {
    if (!activeMedia || activeMedia.kind !== "photo") {
      return;
    }

    const photoIndex = lightboxItems.findIndex((item) => item.url === activeMedia.url);
    openLightbox(photoIndex >= 0 ? photoIndex : 0);
  }

  return (
    <div className="space-y-3">
      <div className={columnWidthClass}>
        <SideMediaArrows
          onPrevious={goToPreviousMedia}
          onNext={goToNextMedia}
          canPrevious={canPrevious}
          canNext={canNext}
          hidden={heroMediaItems.length < 2}
        >
          <div className="relative overflow-hidden rounded-[28px] border border-slate-200/70 bg-slate-950 shadow-[0_35px_80px_-48px_rgba(15,23,42,0.55)] dark:border-white/10">
            <div
              className={cn(
                "relative aspect-[9/16] overflow-hidden touch-pan-y [&:fullscreen]:bg-black",
                // The sticky contact bar is public-only; previews keep the full frame.
                layoutMode === "public" && POST_MEDIA_FIRST_SCREEN_HEIGHT
              )}
              ref={mediaFrameRef}
              {...swipeHandlers}
              {...media.handlers}
            >
              {activeMedia?.kind === "video" ? (
                <VideoViewTracker
                  targetId={business.id}
                  targetType="business"
                  surface="detail"
                  enabled={layoutMode === "public" && business.status === "live"}
                >
                  <ProfileVideoPlayer
                    ref={videoRef}
                    src={activeMedia.url}
                    poster={activeMedia.poster}
                    prioritizePoster={activeMediaIndex === 0}
                    posterSizes="(max-width: 640px) 320px, 330px"
                    autoPlayOnMobile={false}
                    title={business.business_name}
                    mediaFit="contain"
                    videoClassName="object-contain"
                    skipSeconds={10}
                    showErrorState
                    fullscreenTargetRef={mediaFrameRef}
                  />
                </VideoViewTracker>
              ) : activeMedia?.kind === "photo" ? (
                <button
                  type="button"
                  className="relative h-full w-full cursor-zoom-in"
                  onClick={openActivePhotoInLightbox}
                  aria-label={`View ${business.business_name} media fullscreen`}
                >
                  <Image
                    src={activeMedia.url}
                    alt=""
                    aria-hidden="true"
                    fill
                    priority={activeMediaIndex === 0}
                    // Blur backdrop is desktop-only: full-width Gaussian blur is a
                    // severe mobile GPU cost (see video-card-player SmartFitBackdrop).
                    className="absolute inset-0 scale-110 object-cover opacity-75 blur-none brightness-100 md:blur-2xl md:brightness-75 md:motion-reduce:blur-none"
                    sizes="(max-width: 640px) 320px, 330px"
                  />
                  <div className="absolute inset-0 bg-black/35" aria-hidden="true" />
                  <Image
                    src={activeMedia.url}
                    alt={`${business.business_name} hero`}
                    fill
                    className="object-contain"
                    priority
                    fetchPriority="high"
                    sizes="(max-width: 640px) 320px, 330px"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/60 via-black/5 to-transparent" />
                  <div className="absolute bottom-4 right-4 rounded-full bg-black/50 p-2 text-white backdrop-blur-sm">
                    <Maximize2 className="h-4 w-4" />
                  </div>
                </button>
              ) : (
                <div className="flex h-full items-center justify-center bg-gradient-to-br from-brand-blue/85 via-brand-blue to-slate-950">
                  <Store className="h-16 w-16 text-white/35" />
                </div>
              )}

              {/* A repeat of the page heading, so screen readers skip it. Photos
                only: a video keeps its picture clear (the heading and logo
                follow under it). */}
              <div
                aria-hidden="true"
                data-post-caption
                className={cn(
                  "pointer-events-none absolute inset-x-0 p-4 transition-opacity duration-300 motion-reduce:transition-none",
                  // Phones: shading strong enough for the place line (at least 65% black under the text).
                  "max-md:bg-[linear-gradient(to_top,rgb(0_0_0/0.8),rgb(0_0_0/0.65)_calc(100%_-_2.5rem),transparent)] max-md:pt-10",
                  isVideo ? "hidden" : "bottom-0 z-[15]",
                  media.playing ? "opacity-0" : "opacity-100"
                )}
              >
                <div className="flex items-end gap-2.5 drop-shadow-md">
                  <div className="h-8 w-8 shrink-0 overflow-hidden rounded-full border border-white/30 bg-white shadow-md dark:bg-warm-900">
                    {business.logo_url ? (
                      <Image
                        src={normalizeMediaUrl(business.logo_url)}
                        alt={`${business.business_name} logo`}
                        width={32}
                        height={32}
                        className="h-full w-full rounded-full object-contain"
                      />
                    ) : (
                      <div className="flex h-full w-full items-center justify-center rounded-full bg-muted text-muted-foreground">
                        <Store className="h-4 w-4" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1 text-left text-white">
                    <p className="text-xs font-semibold text-white/70">
                      {family === "tourism" ? "Tourism & Hospitality" : "Business Profile"}
                    </p>
                    <p className="line-clamp-2 text-sm font-semibold leading-tight sm:text-lg">
                      {business.business_name}
                    </p>
                    {captionPlace ? (
                      <CaptionPlace
                        location={captionPlace}
                        className="mt-1 text-xs sm:text-sm md:hidden"
                      />
                    ) : null}
                  </div>
                </div>
              </div>

              {heroMediaItems.length > 1 ? (
                <>
                  <button
                    type="button"
                    onClick={goToPreviousMedia}
                    disabled={!canPrevious}
                    className="absolute left-3 top-1/2 z-30 hidden h-10 w-10 lg:flex [:fullscreen_&]:flex -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/50 text-white shadow-lg transition hover:bg-black/70 disabled:pointer-events-none disabled:opacity-35"
                    aria-label="Previous media"
                    data-carousel-control="true"
                  >
                    <ChevronLeft className="h-5 w-5" />
                  </button>
                  <button
                    type="button"
                    onClick={goToNextMedia}
                    disabled={!canNext}
                    className="absolute right-3 top-1/2 z-30 hidden h-10 w-10 lg:flex [:fullscreen_&]:flex -translate-y-1/2 items-center justify-center rounded-full border border-white/15 bg-black/50 text-white shadow-lg transition hover:bg-black/70 disabled:pointer-events-none disabled:opacity-35"
                    aria-label="Next media"
                    data-carousel-control="true"
                  >
                    <ChevronRight className="h-5 w-5" />
                  </button>
                </>
              ) : null}
            </div>
          </div>
        </SideMediaArrows>
      </div>

      {heroMediaItems.length > 1 && (
        <div className="mx-auto flex max-w-[520px] gap-2 overflow-x-auto pb-1 lg:max-w-none">
          {heroMediaItems.map((item, index) => (
            <button
              key={item.key}
              type="button"
              onClick={() => setActiveMediaIndex(index)}
              className={`group relative aspect-[9/16] w-20 shrink-0 overflow-hidden rounded-2xl ring-2 transition-all ${
                index === activeMediaIndex ? "ring-brand-blue shadow-md" : "ring-transparent"
              }`}
              aria-label={`View ${item.label}`}
              aria-current={index === activeMediaIndex ? "true" : undefined}
              data-carousel-control="true"
            >
              {item.kind === "video" ? (
                <>
                  {item.poster ? (
                    <Image
                      src={item.poster}
                      alt="Profile video thumbnail"
                      fill
                      className="object-cover transition-transform group-hover:scale-105"
                      sizes="80px"
                      fetchPriority="low"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center bg-slate-950 text-white/70">
                      <Play className="h-5 w-5" />
                    </div>
                  )}
                  <div className="absolute inset-0 bg-black/25" />
                  <div className="absolute inset-0 flex items-center justify-center">
                    <div className="rounded-full bg-white/90 p-2 shadow-lg backdrop-blur-sm">
                      <Play className="h-4 w-4 fill-black text-black" />
                    </div>
                  </div>
                </>
              ) : (
                <Image
                  src={item.url}
                  alt={`${business.business_name} ${item.label}`}
                  fill
                  className="object-cover"
                  sizes="80px"
                  fetchPriority="low"
                />
              )}
            </button>
          ))}
        </div>
      )}

      {/* Full-screen video plays count toward engaged watch time. */}
      <VideoViewTracker
        targetId={business.id}
        targetType="business"
        surface="lightbox"
        enabled={layoutMode === "public" && business.status === "live"}
      >
        <MediaLightbox
          items={lightboxItems}
          startIndex={lightboxStart}
          isOpen={lightboxOpen}
          onClose={closeLightbox}
        />
      </VideoViewTracker>
    </div>
  );
}
