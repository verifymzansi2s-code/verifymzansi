import { countOutcome } from "@/lib/analytics/outcome-beacon";
import type { BrowserOutcome } from "@/lib/analytics/outcomes";
import { isLightCopyUrl } from "@/lib/media/video-copies";

/**
 * Watches every video on the page from one place, so no player has to report
 * for itself: media events do not bubble, but a capturing listener on the
 * document sees them all. Each file is counted once per video element, from
 * the moment it is asked to play: it started (within 3 seconds, or later), it
 * had not after 15, or it failed; and once more if it then stopped to load. A
 * file that fails while it is still loading counts too: the browser then never
 * asks it to play. A light copy that fails does not: the player goes on in HD
 * (hooks/use-video-source.ts), and that file is watched as a new one.
 */
const SLOW_AFTER_MS = 3_000;
const NOT_STARTED_AFTER_MS = 15_000;

type Watched = {
  src: string;
  askedAt: number;
  timer: ReturnType<typeof setTimeout> | null;
  counted: boolean;
  /** The picture moved. */
  started: boolean;
  stalled: boolean;
};

/** Files from our own storage; not the camera or a file chosen on the phone. */
const isRemote = (src: string) => /^https?:/.test(src);

export function watchVideoStarts(root: Document = document): () => void {
  const videos = new WeakMap<HTMLVideoElement, Watched>();
  const timers = new Set<ReturnType<typeof setTimeout>>();

  const stopTimer = (watched: Watched) => {
    if (!watched.timer) return;
    clearTimeout(watched.timer);
    timers.delete(watched.timer);
    watched.timer = null;
  };
  const settle = (watched: Watched, outcome: BrowserOutcome) => {
    stopTimer(watched);
    if (watched.counted) return;
    watched.counted = true;
    countOutcome(outcome);
  };

  function onEvent(event: Event) {
    const video = event.target;
    if (!(video instanceof HTMLVideoElement)) return;
    const src = video.currentSrc || video.src;
    let watched = videos.get(video);
    if (watched && watched.src !== src) {
      stopTimer(watched);
      watched = undefined;
    }
    switch (event.type) {
      case "play": {
        if (watched || !isRemote(src)) return;
        const started: Watched = {
          src,
          askedAt: performance.now(),
          timer: null,
          counted: false,
          started: false,
          stalled: false,
        };
        videos.set(video, started);
        started.timer = setTimeout(() => {
          timers.delete(started.timer!);
          started.timer = null;
          // Paused, removed or in the background: nobody is waiting for it.
          if (video.paused || !video.isConnected || root.visibilityState === "hidden")
            videos.delete(video);
          else settle(started, "video_not_started");
        }, NOT_STARTED_AFTER_MS);
        timers.add(started.timer);
        return;
      }
      case "playing":
        if (!watched) return;
        // Counted as never started: a later start cannot make it one that stopped.
        watched.started ||= !watched.counted;
        settle(
          watched,
          performance.now() - watched.askedAt > SLOW_AFTER_MS ? "video_slow" : "video_started"
        );
        return;
      case "waiting":
        // Moving the slider also waits; that is not a stall.
        if (!watched?.started || watched.stalled || video.seeking || video.ended) return;
        watched.stalled = true;
        countOutcome("video_stalled");
        return;
      case "pause":
        // Scrolled past or stopped before it started: ask again next time.
        if (watched && !watched.counted) {
          stopTimer(watched);
          videos.delete(video);
        }
        return;
      case "error":
        // An aborted load is the page's own doing (scrolled past, file changed).
        if (!isRemote(src) || !video.error) return;
        if (video.error.code === MediaError.MEDIA_ERR_ABORTED) return;
        if (isLightCopyUrl(src)) {
          if (watched) stopTimer(watched);
          videos.delete(video);
          return;
        }
        if (!watched) {
          watched = {
            src,
            askedAt: 0,
            timer: null,
            counted: false,
            started: false,
            stalled: false,
          };
          videos.set(video, watched);
        }
        settle(watched, "video_failed");
    }
  }

  const types = ["play", "playing", "waiting", "pause", "error"];
  for (const type of types) root.addEventListener(type, onEvent, true);
  return () => {
    for (const type of types) root.removeEventListener(type, onEvent, true);
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
  };
}
