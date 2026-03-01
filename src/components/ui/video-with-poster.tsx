"use client";

import { forwardRef, useCallback, useRef, useState, type VideoHTMLAttributes } from "react";
import { Play } from "lucide-react";
import { useVideoThumbnail } from "@/hooks/use-video-thumbnail";
import { cn } from "@/lib/utils";

/* ------------------------------------------------------------------ */
/*  Props                                                              */
/* ------------------------------------------------------------------ */

export interface VideoWithPosterProps extends Omit<
  VideoHTMLAttributes<HTMLVideoElement>,
  "poster"
> {
  /** Video source URL */
  src: string;
  /** Optional static fallback image URL shown while thumbnail generates */
  posterFallback?: string;
  /** Extra class names applied to the outer wrapper div */
  wrapperClassName?: string;
  /** Class names applied to the play-button overlay */
  playButtonClassName?: string;
  /** If true the video starts immediately (no poster click-to-play) */
  immediatePlay?: boolean;
}

/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

/**
 * Renders a video with a generated poster thumbnail.
 *
 * **Default behaviour (gallery / detail views):**
 * Shows the auto-generated thumbnail (or `posterFallback`) with a centred
 * Play button. Clicking starts the video. This avoids blank frames while
 * the browser fetches the video stream.
 *
 * **`immediatePlay` mode (card / hero auto-play views):**
 * Renders a standard `<video>` element with the generated thumbnail set as
 * the native `poster` attribute so there is something visible before the
 * browser has downloaded enough data to paint the first frame.
 */
export const VideoWithPoster = forwardRef<HTMLVideoElement, VideoWithPosterProps>(
  function VideoWithPoster(
    {
      src,
      posterFallback,
      wrapperClassName,
      playButtonClassName,
      immediatePlay = false,
      className,
      ...videoProps
    },
    forwardedRef
  ) {
    const { thumbnailUrl } = useVideoThumbnail(src);
    const [activated, setActivated] = useState(false);
    const internalRef = useRef<HTMLVideoElement | null>(null);

    // Merge forwarded ref with internal ref
    const setRef = useCallback(
      (node: HTMLVideoElement | null) => {
        internalRef.current = node;
        if (typeof forwardedRef === "function") {
          forwardedRef(node);
        } else if (forwardedRef) {
          (forwardedRef as React.MutableRefObject<HTMLVideoElement | null>).current = node;
        }
      },
      [forwardedRef]
    );

    const poster = thumbnailUrl ?? posterFallback ?? undefined;

    /* ---- Immediate-play mode (cards / heroes that autoplay) ---- */
    if (immediatePlay) {
      return (
        <video
          ref={setRef}
          src={src}
          poster={poster}
          className={className}
          preload="none"
          {...videoProps}
        />
      );
    }

    /* ---- Click-to-play mode (gallery / detail views) ---- */
    if (activated) {
      return (
        <video ref={setRef} key={src} src={src} autoPlay className={className} {...videoProps} />
      );
    }

    // Poster / thumbnail state
    return (
      <div
        role="button"
        tabIndex={0}
        aria-label="Play video"
        className={cn("relative cursor-pointer select-none", wrapperClassName)}
        onClick={() => setActivated(true)}
        onKeyDown={(e) => {
          if (e.key === "Enter" || e.key === " ") {
            e.preventDefault();
            setActivated(true);
          }
        }}
      >
        {/* Thumbnail / poster background */}
        {poster ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={poster}
            alt="Video thumbnail"
            className={cn("w-full h-full object-cover", className)}
            draggable={false}
          />
        ) : (
          // Minimal grey placeholder while thumbnail is being generated
          <div className={cn("w-full h-full bg-warm-200 dark:bg-warm-700", className)} />
        )}

        {/* Centred play button overlay */}
        <div
          className={cn(
            "absolute inset-0 flex items-center justify-center",
            "bg-black/20 transition-colors hover:bg-black/30",
            playButtonClassName
          )}
        >
          <div className="flex h-14 w-14 items-center justify-center rounded-full bg-black/50 backdrop-blur-sm text-white shadow-lg transition-transform hover:scale-110">
            <Play className="h-6 w-6 fill-white" />
          </div>
        </div>
      </div>
    );
  }
);
