"use client";

import { useEffect } from "react";

/** Counts videos that start, start late or fail (lib/media/video-start-watch.ts).
 * Loaded after the page is ready, so it never competes with it. */
export function VideoStartWatcher() {
  useEffect(() => {
    let stop: (() => void) | undefined;
    let gone = false;
    void import("@/lib/media/video-start-watch")
      .then(({ watchVideoStarts }) => {
        if (!gone) stop = watchVideoStarts();
      })
      .catch(() => {
        // Counting must never affect the page.
      });
    return () => {
      gone = true;
      stop?.();
    };
  }, []);
  return null;
}
