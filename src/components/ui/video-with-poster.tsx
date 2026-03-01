"use client";

import { forwardRef, useCallback, useRef, useState, type VideoHTMLAttributes } from "react";
import { Play } from "lucide-react";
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
  /** Image URL to show as the cover before the video plays (e.g. first listing photo) */
  posterUrl?: string;
  /** Extra class names applied to the outer wrapper div */
  wrapperClassName?: string;
  /** Class names applied to the play-button overlay */
  playButtonClassName?: string;
  /** If true the video loads immediately (no poster click-to-play) */
  immediatePlay?: boolean;
}

/* ------------------------------------------------------------------ */
/*  Component                                                          */
/* ------------------------------------------------------------------ */

/**
 * Renders a video with a fast-loading cover image.
 *
 * **Default behaviour (gallery / detail views):**
 * Shows `posterUrl` (typically the listing's first photo) with a centred
 * Play button. Clicking swaps in the `<video>` and starts playback.
 * This avoids blank frames entirely — images load much faster than video.
 *
 * **`immediatePlay` mode (card / hero auto-play views):**
 * Renders a standard `<video>` element with the native `poster` attribute
 * set to `posterUrl` so there is something visible before the browser
 * has downloaded enough video data to paint the first frame.
 */
export const VideoWithPoster = forwardRef<HTMLVideoElement, VideoWithPosterProps>(
  function VideoWithPoster(
    {
      src,
      posterUrl,
      wrapperClassName,
      playButtonClassName,
      immediatePlay = false,
      className,
      ...videoProps
    },
    forwardedRef
  ) {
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

    /* ---- Immediate-play mode (cards / heroes that autoplay) ---- */
    if (immediatePlay) {
      return (
        <video
          ref={setRef}
          src={src}
          poster={posterUrl}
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

    // Poster / cover image state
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
        {/* Cover image or gradient placeholder */}
        {posterUrl ? (
          /* eslint-disable-next-line @next/next/no-img-element */
          <img
            src={posterUrl}
            alt="Video thumbnail"
            className={cn("w-full h-full object-cover", className)}
            draggable={false}
          />
        ) : (
          // Gradient placeholder — no network request, loads instantly
          <div
            className={cn(
              "w-full h-full bg-gradient-to-br from-warm-200 to-warm-300 dark:from-warm-700 dark:to-warm-800",
              className
            )}
          />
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
