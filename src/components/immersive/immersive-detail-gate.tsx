"use client";

import {
  Component,
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ClassicSuppressionProvider } from "@/components/immersive/classic-suppression";
import dynamic from "next/dynamic";
import { PostDetailLoading } from "@/components/immersive/post-detail-loading";
import { IMMERSIVE_MIN_WIDTH_QUERY } from "@/lib/feed/session";
import type { FeedSlide } from "@/lib/feed/types";

interface PreviewMedia {
  image: string | null;
  title: string;
}

const PreviewMediaContext = createContext<PreviewMedia | null>(null);

function DynamicPostDetailLoading() {
  const preview = useContext(PreviewMediaContext);
  return (
    <PostDetailLoading
      desktopOnly
      previewImage={preview?.image ?? null}
      previewTitle={preview?.title}
    />
  );
}

function firstPictureOf(slide: FeedSlide): string | null {
  const item = slide.media?.[0];
  if (!item) return null;
  return item.kind === "photo" ? item.url : (item.poster ?? null);
}

// Start fetching the desktop viewer chunk immediately on desktop viewports so
// chunk download overlaps with React hydration instead of waiting for effects.
if (
  typeof window !== "undefined" &&
  typeof window.matchMedia === "function" &&
  window.matchMedia(IMMERSIVE_MIN_WIDTH_QUERY).matches
) {
  void import("@/components/immersive/immersive-viewer").catch(() => {});
}

// Loaded only on desktop; a failed download falls back to the classic page.
const ImmersiveViewer = dynamic(
  () => import("@/components/immersive/immersive-viewer").then((module) => module.ImmersiveViewer),
  {
    ssr: false,
    loading: DynamicPostDetailLoading,
  }
);

const useIsomorphicLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

class ViewerBoundary extends Component<
  { children: ReactNode; onFail: () => void },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch(error: Error) {
    console.error("[ImmersiveViewer]", error);
    this.props.onFail();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

type Mode = "pending" | "immersive" | "classic";

function pageShell(): HTMLElement | null {
  return document.querySelector<HTMLElement>("[data-desktop-scale]");
}

/**
 * Desktop (1024px and wider) post pages open in the full-screen viewer; phones
 * and tablets keep the classic page, which the server always renders (search
 * engines, no-JavaScript visitors and the fallback all get it).
 *
 * Before the browser runs any script the classic page is covered by the brand
 * surface for up to three seconds (CSS only, see globals.css), so the switch
 * never flashes. If the viewer fails, the classic page comes back and counts
 * the visit itself.
 */
/** The viewer is never the suppressed classic page. */
const notSuppressed = () => false;
const suppressed = () => true;

export function ImmersiveDetailGate({
  initialSlide,
  children,
}: {
  initialSlide: FeedSlide;
  children: ReactNode;
}) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const classicRef = useRef<HTMLDivElement>(null);
  // Decided in the first browser render, before any child effect reads it.
  // Never rendered, so it cannot cause a hydration mismatch.
  const [desktopAtStart] = useState(
    () => typeof window !== "undefined" && window.matchMedia(IMMERSIVE_MIN_WIDTH_QUERY).matches
  );
  const fellBack = useRef(false);
  const [mode, setMode] = useState<Mode>("pending");
  // Changing the getter wakes the classic player when the window becomes narrow.
  const isSuppressed =
    mode === "immersive" || (mode === "pending" && desktopAtStart) ? suppressed : notSuppressed;
  const activeHref = useRef(initialSlide.href);

  useIsomorphicLayoutEffect(() => {
    const query = window.matchMedia(IMMERSIVE_MIN_WIDTH_QUERY);
    if (query.matches) {
      // Reserve viewport height BEFORE hiding classic content so sibling footers
      // never shift into the desktop viewport (even under .desktop-page-scale).
      wrapperRef.current?.classList.add("min-h-[200vh]");
      // Hide synchronously so the classic player never starts behind the viewer.
      classicRef.current?.setAttribute("hidden", "");
      setMode("immersive");
    } else {
      setMode("classic");
    }
  }, []);

  useEffect(() => {
    const query = window.matchMedia(IMMERSIVE_MIN_WIDTH_QUERY);
    function onChange() {
      if (fellBack.current) return;
      if (query.matches) {
        setMode("immersive");
        return;
      }
      // Narrowing the window: show the classic page of the post on screen,
      // never the stale page of the post that was opened first.
      const current = `${window.location.pathname}`;
      if (activeHref.current !== initialSlide.href || current !== initialSlide.href) {
        window.location.assign(activeHref.current);
        return;
      }
      setMode("classic");
    }
    query.addEventListener("change", onChange);
    return () => query.removeEventListener("change", onChange);
  }, [initialSlide.href]);

  useEffect(() => {
    if (mode !== "immersive") return;
    const shell = pageShell();
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    // The page underneath is out of reach while the viewer is open.
    shell?.setAttribute("inert", "");
    root.style.overflow = "hidden";
    return () => {
      shell?.removeAttribute("inert");
      root.style.overflow = previousOverflow;
    };
  }, [mode]);

  const fallBack = useCallback(() => {
    fellBack.current = true;
    wrapperRef.current?.classList.remove("min-h-[200vh]");
    classicRef.current?.removeAttribute("hidden");
    // The classic page's own view hook resumes with the player.
    setMode("classic");
  }, []);

  const previewMedia: PreviewMedia = {
    image: firstPictureOf(initialSlide),
    title: initialSlide.title,
  };

  return (
    <ClassicSuppressionProvider value={isSuppressed}>
      <div ref={wrapperRef} className={mode === "immersive" ? "min-h-[200vh]" : undefined}>
        <div
          ref={classicRef}
          data-immersive-pending={mode === "pending" ? "" : undefined}
          hidden={mode === "immersive"}
        >
          {children}
        </div>
        {/* Desktop SSR preview: paints the 9:16 stage hero image immediately at
            first paint (hidden on mobile and no-JS via CSS) instead of waiting
            behind a blank curtain while the interactive viewer chunk loads. */}
        {mode === "pending" && previewMedia.image ? (
          <div data-immersive-pending-preview="" aria-hidden="true">
            <PostDetailLoading
              desktopOnly
              previewImage={previewMedia.image}
              previewTitle={previewMedia.title}
            />
          </div>
        ) : null}
        {/* Keep main-column height while the portaled viewer covers the screen so
            the sibling footer never jumps upward into the viewport (CLS). */}
        {mode === "immersive" ? (
          <div aria-hidden="true" data-immersive-spacer className="min-h-[200vh]" />
        ) : null}
      </div>
      {mode === "immersive"
        ? createPortal(
            // Context passes through portals: without this reset the viewer's own
            // videos read the classic page's suppression and never get a source.
            <ClassicSuppressionProvider value={notSuppressed}>
              <PreviewMediaContext.Provider value={previewMedia}>
                <ViewerBoundary onFail={fallBack}>
                  <ImmersiveViewer
                    initialSlide={initialSlide}
                    onActiveHrefChange={(href) => {
                      activeHref.current = href;
                    }}
                  />
                </ViewerBoundary>
              </PreviewMediaContext.Provider>
            </ClassicSuppressionProvider>,
            document.body
          )
        : null}
    </ClassicSuppressionProvider>
  );
}
