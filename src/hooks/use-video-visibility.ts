import { useEffect, useRef, type RefObject } from "react";

/**
 * Hook that pauses/plays a video element based on viewport visibility.
 * Uses IntersectionObserver to save bandwidth on data-limited connections.
 *
 * @returns A ref to attach to the <video> element
 */
export function useVideoVisibility(): RefObject<HTMLVideoElement | null> {
  const videoRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting) {
          el.play().catch(() => {
            /* autoplay may be blocked */
          });
        } else {
          el.pause();
        }
      },
      { threshold: 0.25 }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  return videoRef;
}
