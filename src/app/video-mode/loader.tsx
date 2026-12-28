"use client";

import Image from "next/image";
import { useRouter } from "next/navigation";
import { useEffect, useState, type ComponentType } from "react";
import { areaBrowse, type FeedBrowse } from "@/lib/feed/browse";
import { listHrefForBrowse, readRememberedArea } from "@/lib/feed/video-mode";
import { VIDEO_MODE_DESKTOP_QUERY } from "@/lib/feed/video-mode-keys";
import type { VideoModeStart } from "@/components/video-mode/use-video-mode-feed";

type VideoModeViewerComponent = ComponentType<{
  initialBrowse: FeedBrowse;
  start?: VideoModeStart | null;
}>;

let viewerPromise: Promise<VideoModeViewerComponent> | null = null;

function loadVideoModeViewer(): Promise<VideoModeViewerComponent> {
  if (!viewerPromise) {
    viewerPromise = import("@/components/video-mode/video-mode-viewer")
      .then((module) => module.VideoModeViewer)
      .catch((error: unknown) => {
        viewerPromise = null;
        throw error;
      });
  }
  return viewerPromise;
}

// Start fetching the interactive viewer chunk on mobile as soon as this module
// evaluates, overlapping chunk download with React hydration instead of waiting
// for a post-hydration effect. Desktops redirect without downloading it.
if (
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  !window.matchMedia(VIDEO_MODE_DESKTOP_QUERY).matches
) {
  void loadVideoModeViewer().catch(() => {});
}

function firstPictureOf(start: VideoModeStart | null): string | null {
  const item = start?.slide?.media[0];
  if (!item) return null;
  return item.kind === "photo" ? item.url : (item.poster ?? null);
}

export function BrandLoading({
  firstPicture,
  loadingFrame = false,
}: {
  firstPicture?: string | null;
  /** Route loading file: leave `id="main-content"` to the viewer that replaces it. */
  loadingFrame?: boolean;
}) {
  return (
    <div
      id={loadingFrame ? undefined : "main-content"}
      className="fixed inset-0 z-50 bg-brand-green-950"
      role="status"
      aria-label="Loading Video mode"
    >
      <div className="mzansi-pattern pointer-events-none absolute inset-0 opacity-[0.09] invert" />
      {/* Paint the server-preloaded first post cover immediately on phones while
          the interactive viewer chunk downloads so mobile LCP is never delayed. */}
      {firstPicture ? (
        <div className="absolute inset-0 bg-black lg:hidden">
          <Image
            src={firstPicture}
            alt=""
            fill
            sizes="100vw"
            priority
            fetchPriority="high"
            className="object-contain object-top"
          />
        </div>
      ) : null}
    </div>
  );
}

interface ReadyViewerState {
  Viewer: VideoModeViewerComponent;
  initialBrowse: FeedBrowse;
  matchingStart: VideoModeStart | null;
}

export function VideoModeLoader({
  browse,
  start,
  startVertical,
}: {
  browse: FeedBrowse | null;
  start: VideoModeStart | null;
  startVertical?: FeedBrowse["vertical"];
}) {
  const router = useRouter();
  const [ready, setReady] = useState<ReadyViewerState | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let cancelled = false;
    // Without a section in the address, open the one used last (Market at first).
    const initial = browse ?? areaBrowse(readRememberedArea());
    // Desktops keep the lists and the desktop post viewer: go there before loading anything.
    const desktop =
      typeof window.matchMedia === "function" &&
      window.matchMedia(VIDEO_MODE_DESKTOP_QUERY).matches;
    if (desktop) {
      router.replace(listHrefForBrowse(initial));
      return;
    }
    // Reuse the server-preloaded first post whenever the opened vertical matches
    // what the server read (including bare /video-mode opening Market).
    const matchingStart =
      start && (browse || (startVertical && initial.vertical === startVertical)) ? start : null;

    loadVideoModeViewer()
      .then((Viewer) => {
        if (!cancelled) {
          setReady({ Viewer, initialBrowse: initial, matchingStart });
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoadFailed(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [browse, router, start, startVertical, attempt]);

  if (ready) {
    const { Viewer, initialBrowse, matchingStart } = ready;
    return <Viewer initialBrowse={initialBrowse} start={matchingStart} />;
  }

  if (loadFailed) {
    return (
      <div
        id="main-content"
        className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-4 bg-brand-green-950 px-6 text-center text-white"
      >
        <p className="text-sm text-white/80">Video mode could not load. Check your connection.</p>
        <button
          type="button"
          onClick={() => {
            setLoadFailed(false);
            setAttempt((value) => value + 1);
          }}
          className="h-11 rounded-full bg-white px-5 text-sm font-semibold text-brand-green-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-gold-300"
        >
          Try again
        </button>
      </div>
    );
  }

  // Keep a single stable BrandLoading tree mounted from SSR until the viewer
  // chunk resolves (eliminates the double-unmount LCP reset during hydration).
  return <BrandLoading firstPicture={firstPictureOf(start)} />;
}
