import type { CSSProperties, ReactNode } from "react";
import { cn } from "@/lib/utils";
import "@/styles/showroom.css";
import { CATEGORY_SHOWROOMS, type CategoryShowroomContent } from "./category-showroom-content";

export type CategoryShowroomVertical = keyof typeof CATEGORY_SHOWROOMS;

/** Same split as the showroom artwork: portrait phones get the mobile file, the rest this one. */
const DESKTOP_ARTWORK_MEDIA = "(min-width: 768px), (orientation: landscape)";

/** Each area's colours: emerald for Market, charcoal and gold for Business, teal for Tourism. */
export const CATEGORY_THEMES = {
  market: {
    browse: "bg-brand-gold-300 text-brand-green-950 hover:bg-brand-gold-200",
    eyebrow: "bg-brand-gold-300 text-brand-green-950",
    chip: "bg-black/25 ring-white/35 hover:bg-white hover:text-brand-green-950",
  },
  business: {
    browse: "bg-brand-gold-300 text-brand-green-950 hover:bg-brand-gold-200",
    eyebrow: "bg-brand-gold-300/15 text-brand-gold-200 ring-1 ring-inset ring-brand-gold-300/45",
    chip: "bg-white/10 ring-white/25 hover:bg-white hover:text-brand-green-950",
  },
  tourism: {
    browse: "bg-brand-gold-300 text-teal-950 hover:bg-brand-gold-200",
    eyebrow: "bg-teal-950/50 text-brand-gold-200 ring-1 ring-inset ring-brand-gold-300/50",
    chip: "bg-teal-950/35 ring-white/35 hover:bg-white hover:text-teal-950",
  },
} as const;

function Artwork({ content, className }: { content: CategoryShowroomContent; className?: string }) {
  const bg = content.background;
  const mobileSrc = bg.mobileSrc ?? bg.src;
  const desktopPosition = bg.objectPosition ?? "center";
  return (
    <div
      className={cn("pointer-events-none absolute inset-0 overflow-hidden", className)}
      aria-hidden="true"
    >
      <picture>
        <source media={DESKTOP_ARTWORK_MEDIA} srcSet={bg.src} />
        {/* The page's LCP element: one precompressed file, chosen before download. */}
        <img
          src={mobileSrc}
          alt=""
          width={600}
          height={800}
          loading="eager"
          decoding="async"
          fetchPriority="high"
          className="category-showroom-art absolute inset-0 h-full w-full object-cover"
          style={
            {
              "--showroom-desktop-position": desktopPosition,
              "--showroom-mobile-position": bg.mobileObjectPosition ?? desktopPosition,
            } as CSSProperties
          }
          data-showroom-background="responsive"
        />
      </picture>
      <div className="category-showroom-light absolute inset-0" />
    </div>
  );
}

function Intro({
  content,
  vertical,
  large = false,
  frame = false,
}: {
  content: CategoryShowroomContent;
  vertical: CategoryShowroomVertical;
  large?: boolean;
  /** In a loading frame the headline is a picture of the heading, not a second one. */
  frame?: boolean;
}) {
  const theme = CATEGORY_THEMES[vertical];
  const Headline = frame ? "p" : "h2";
  return (
    <>
      <p
        className={cn(
          "inline-flex w-fit items-center rounded-full px-3 py-1 text-xs font-bold",
          theme.eyebrow
        )}
      >
        {content.eyebrow}
      </p>
      <Headline
        id={frame ? undefined : `${vertical}-showroom-title`}
        className={cn(
          "mt-2 font-display font-bold leading-[1.08] tracking-tight text-white [text-wrap:balance]",
          large ? "text-[1.75rem] sm:text-5xl xl:text-6xl" : "text-[1.6rem] sm:text-4xl lg:text-5xl"
        )}
      >
        {content.headline}
      </Headline>
      <p className="mt-2 max-w-xl text-sm leading-relaxed text-white/90 sm:mt-3 sm:text-base lg:text-lg">
        {content.intro}
      </p>
    </>
  );
}

function Shell({
  vertical,
  feedSource,
  className,
  children,
}: {
  vertical: CategoryShowroomVertical;
  feedSource?: string;
  className?: string;
  children: ReactNode;
}) {
  const classes = cn("relative isolate w-full overflow-hidden", className);
  // A loading frame is briefly in the document with the page it stands for, so
  // it carries none of the page's ids, labels or viewer data.
  if (!feedSource)
    return (
      <div data-category-theme={vertical} className={classes}>
        {children}
      </div>
    );
  return (
    <section
      aria-labelledby={`${vertical}-showroom-title`}
      data-category-theme={vertical}
      data-testid="category-showroom"
      // The post viewer opened from here continues through the deck's posts.
      data-feed-source={feedSource}
      className={classes}
    >
      {children}
    </section>
  );
}

interface ShowroomSlots {
  content: CategoryShowroomContent;
  /** The page's viewer data; left out by a loading frame. */
  feedSource?: string;
  chips: ReactNode;
  actions: ReactNode;
  /** Desktop only: the live posts on the right. */
  deck: ReactNode;
}

/**
 * Mzansi Market, "the street market": the market street fills the room, the
 * welcome reads over a warm emerald shade (from the top on phones, from the
 * left on desktop), with live posts on the right on desktop.
 */
function MarketShowroom({ content, feedSource, chips, actions, deck }: ShowroomSlots) {
  return (
    <Shell vertical="market" feedSource={feedSource} className="bg-brand-green-950">
      <Artwork content={content} />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-b from-brand-green-950/90 via-brand-green-950/55 to-brand-green-950/80 lg:bg-gradient-to-r lg:from-brand-green-950/95 lg:via-brand-green-950/60 lg:to-brand-green-950/10"
      />
      <div className="container-page relative flex items-center gap-10 py-6 sm:py-8 lg:min-h-[480px] lg:py-8">
        <div className="min-w-0 max-w-2xl flex-1">
          <Intro content={content} vertical="market" frame={!feedSource} />
          {chips}
          {actions}
        </div>
        <div className="relative z-[2] hidden shrink-0 lg:block ml-auto">{deck}</div>
      </div>
    </Shell>
  );
}

/**
 * Mzansi Business, "the directory": an orderly split. Phones show the business
 * street as a band above a solid green panel carrying the Mzansi pattern;
 * desktop sets the panel on the left with a slanted edge and the street on the
 * right, live profiles on it.
 */
function BusinessShowroom({ content, feedSource, chips, actions, deck }: ShowroomSlots) {
  return (
    <Shell vertical="business" feedSource={feedSource} className="bg-brand-green-900">
      <div
        aria-hidden="true"
        className="mzansi-pattern pointer-events-none absolute inset-0 opacity-[0.08] invert lg:hidden"
      />
      <div className="relative h-16 sm:h-40 lg:absolute lg:inset-0 lg:h-auto">
        <Artwork content={content} />
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-b from-transparent to-brand-green-900 lg:bg-gradient-to-r lg:from-brand-green-900/40 lg:to-transparent"
        />
      </div>
      <div
        aria-hidden="true"
        className="absolute inset-y-0 left-0 hidden w-[58%] bg-brand-green-900 [clip-path:polygon(0_0,100%_0,86%_100%,0_100%)] lg:block"
      >
        <div className="mzansi-pattern absolute inset-0 opacity-[0.08] invert" />
      </div>
      <div className="container-page relative flex items-center gap-10 pb-6 pt-0 sm:pb-8 lg:min-h-[480px] lg:py-8">
        <div className="min-w-0 max-w-xl flex-1">
          <Intro content={content} vertical="business" frame={!feedSource} />
          {chips}
          {actions}
        </div>
        <div className="relative z-[2] hidden shrink-0 lg:block ml-auto mr-6">{deck}</div>
      </div>
    </Shell>
  );
}

/**
 * Tourism & Events, "the travel magazine": the coast and stage fill the room
 * like a cover, a sunset glow at the top and the welcome at the bottom in a
 * larger headline; live places and events sit high on the right on desktop.
 */
function TourismShowroom({ content, feedSource, chips, actions, deck }: ShowroomSlots) {
  return (
    <Shell vertical="tourism" feedSource={feedSource} className="bg-teal-950">
      <Artwork content={content} />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-[radial-gradient(ellipse_at_85%_0%,rgba(255,194,77,0.28),transparent_55%)]"
      />
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-gradient-to-t from-teal-950/95 via-teal-950/50 to-teal-950/10 lg:max-xl:to-teal-950/50 xl:via-teal-950/40"
      />
      {/* Behind the words only, so they read over the bright sand and sea. */}
      <div
        aria-hidden="true"
        className="absolute inset-0 bg-teal-950/35 lg:bg-transparent lg:bg-gradient-to-r lg:from-teal-950/85 lg:via-teal-950/50 lg:via-40% lg:to-transparent lg:to-65%"
      />
      <div className="container-page relative flex min-h-[min(26rem,52svh)] items-end gap-4 py-6 sm:py-8 lg:min-h-[480px] lg:py-8 xl:gap-10">
        <div className="min-w-0 max-w-3xl flex-1">
          <Intro content={content} vertical="tourism" frame={!feedSource} large />
          {chips}
          {actions}
        </div>
        <div className="relative z-[2] hidden shrink-0 lg:block ml-auto self-center xl:self-start">
          {deck}
        </div>
      </div>
    </Shell>
  );
}

/**
 * The look of an area page's welcome, shared by the page (category-showroom)
 * and its loading frame (category-showroom-frame), so the change from one to
 * the other cannot be seen. The frame is in every page's loading screen, so
 * nothing here may import a client component (see check:bundle-budget).
 */
export function CategoryShowroomLayout({
  vertical,
  ...slots
}: { vertical: CategoryShowroomVertical } & Omit<ShowroomSlots, "content">) {
  const content = CATEGORY_SHOWROOMS[vertical];
  if (vertical === "business") return <BusinessShowroom content={content} {...slots} />;
  if (vertical === "tourism") return <TourismShowroom content={content} {...slots} />;
  return <MarketShowroom content={content} {...slots} />;
}
