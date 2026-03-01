"use client";

import { useEffect, useState } from "react";

/**
 * Extracts a thumbnail frame from a video URL using a hidden <video> + <canvas>.
 *
 * Fetches only the video metadata (first few KB), seeks to 0.1 s to avoid
 * black first-frames, then draws the frame onto a canvas and exports a JPEG
 * data-URL suitable for use as a poster image or background-image.
 *
 * @param videoUrl  – The URL of the video to extract a thumbnail from.
 *                    Pass `null` / `undefined` / `""` to skip extraction.
 * @param seekTime  – The time (in seconds) to seek to before capturing.
 *                    Defaults to `0.1`.
 * @returns `{ thumbnailUrl, isLoading }`
 */
export function useVideoThumbnail(
  videoUrl: string | null | undefined,
  seekTime = 0.1
): { thumbnailUrl: string | null; isLoading: boolean } {
  const [thumbnailUrl, setThumbnailUrl] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);

  useEffect(() => {
    if (!videoUrl) {
      setThumbnailUrl(null);
      setIsLoading(false);
      return;
    }

    let cancelled = false;
    setIsLoading(true);
    setThumbnailUrl(null);

    const video = document.createElement("video");
    video.crossOrigin = "anonymous";
    video.preload = "metadata";
    video.muted = true;
    video.playsInline = true;
    // Prevent the hidden video from consuming bandwidth beyond metadata
    video.setAttribute("preload", "metadata");

    const cleanup = () => {
      video.removeAttribute("src");
      video.load(); // release network resources
    };

    const handleError = () => {
      if (!cancelled) {
        setThumbnailUrl(null);
        setIsLoading(false);
      }
      cleanup();
    };

    const handleSeeked = () => {
      if (cancelled) {
        cleanup();
        return;
      }

      try {
        const canvas = document.createElement("canvas");
        canvas.width = video.videoWidth || 640;
        canvas.height = video.videoHeight || 360;

        const ctx = canvas.getContext("2d");
        if (ctx) {
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
          const dataUrl = canvas.toDataURL("image/jpeg", 0.7);
          if (!cancelled) {
            setThumbnailUrl(dataUrl);
          }
        }
      } catch {
        // canvas tainted or other error – fall back to null
      } finally {
        if (!cancelled) {
          setIsLoading(false);
        }
        cleanup();
      }
    };

    const handleLoadedData = () => {
      if (cancelled) {
        cleanup();
        return;
      }
      // Seek slightly past 0 to avoid common black first-frame
      video.currentTime = seekTime;
    };

    video.addEventListener("loadeddata", handleLoadedData);
    video.addEventListener("seeked", handleSeeked);
    video.addEventListener("error", handleError);

    video.src = videoUrl;

    return () => {
      cancelled = true;
      video.removeEventListener("loadeddata", handleLoadedData);
      video.removeEventListener("seeked", handleSeeked);
      video.removeEventListener("error", handleError);
      cleanup();
    };
  }, [videoUrl, seekTime]);

  return { thumbnailUrl, isLoading };
}
