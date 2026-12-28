import { cache, Suspense } from "react";
import Link from "next/link";
import { ArrowRight } from "lucide-react";
import { feedSourceAttribute } from "@/lib/feed/session";
import { loadShowroomItems } from "@/lib/showroom/feed";
import { cn } from "@/lib/utils";
import {
  CATEGORY_LISTINGS_ID,
  CATEGORY_SHOWROOMS,
  type CategoryShowroomContent,
} from "./category-showroom-content";
import {
  CATEGORY_THEMES,
  CategoryShowroomLayout,
  type CategoryShowroomVertical,
} from "./category-showroom-layout";
import { CategoryExploreButton } from "./category-explore-button";
import { CategoryVideoModeButton } from "./category-video-mode-button";
import { CategoryShowroomDeck } from "./category-showroom-deck";
import { preloadShowroomBackground } from "./showroom-section-shell";

/** One read of the area's posts per request, shared by the deck and the swipe button. */
const loadAreaItems = cache((vertical: CategoryShowroomVertical) => loadShowroomItems(vertical));

function Chips({
  content,
  vertical,
}: {
  content: CategoryShowroomContent;
  vertical: CategoryShowroomVertical;
}) {
  const chipClass = cn(
    "inline-flex h-11 items-center justify-center rounded-full px-4 text-sm font-semibold text-white ring-1 ring-inset transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
    CATEGORY_THEMES[vertical].chip
  );
  return (
    <nav aria-label={`${content.eyebrow} categories`} className="mt-4 sm:mt-5">
      <ul
        className={cn(
          "flex gap-2 pb-1",
          vertical === "tourism"
            ? "flex-col"
            : "-mx-4 overflow-x-auto px-4 scrollbar-hide sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0"
        )}
      >
        {content.chips.map((chip) => (
          <li
            key={chip.href}
            className={chip.shortcuts ? "flex items-center gap-1.5 sm:gap-2" : "shrink-0"}
          >
            <Link
              href={chip.href}
              // The area pages share a per-visitor request limit; six chips
              // prefetching would spend it on every visit.
              prefetch={false}
              className={cn(
                chipClass,
                chip.shortcuts &&
                  "w-16 shrink-0 bg-teal-950/70 px-1 text-xs text-brand-gold-200 sm:w-20 sm:text-sm"
              )}
            >
              {chip.label}
            </Link>
            {chip.shortcuts ? (
              <ul
                aria-label={chip.label}
                className="grid min-w-0 max-w-sm flex-1 grid-cols-3 gap-1.5"
              >
                {chip.shortcuts.map((shortcut) => (
                  <li key={shortcut.href}>
                    <Link
                      href={shortcut.href}
                      prefetch={false}
                      className={cn(
                        chipClass,
                        "w-full px-1 text-center text-xs leading-tight sm:text-sm"
                      )}
                    >
                      {shortcut.label}
                    </Link>
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ul>
    </nav>
  );
}

function Actions({
  content,
  vertical,
}: {
  content: CategoryShowroomContent;
  vertical: CategoryShowroomVertical;
}) {
  return (
    <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-3">
      {/* Phones and tablets: Video mode. Desktop: the post viewer on the deck's front post. */}
      <Suspense fallback={<MainButtons content={content} vertical={vertical} />}>
        <AreaMainButtons content={content} vertical={vertical} />
      </Suspense>
      <Link
        href={content.postHref}
        className="hidden h-11 items-center gap-1 px-1 text-sm font-semibold text-white underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white sm:inline-flex"
      >
        {content.postLabel}
        <ArrowRight aria-hidden="true" className="h-4 w-4" />
      </Link>
    </div>
  );
}

function MainButtons({
  content,
  vertical,
}: {
  content: CategoryShowroomContent;
  vertical: CategoryShowroomVertical;
}) {
  const primary = CATEGORY_THEMES[vertical].browse;
  return (
    <>
      <CategoryVideoModeButton label={content.swipeLabel} className={primary} />
      <CategoryExploreButton
        frontKey={vertical}
        label={content.exploreLabel}
        fallbackHref={`#${CATEGORY_LISTINGS_ID}`}
        fallbackLabel={content.browseLabel}
        className={primary}
      />
    </>
  );
}

/**
 * The welcome's main buttons, shown while the area's posts load. An area with
 * no posts has nothing to swipe through or explore, so they go and the
 * listings' empty box ("Post a listing") is the screen's one main button
 * (group 66).
 */
async function AreaMainButtons({
  content,
  vertical,
}: {
  content: CategoryShowroomContent;
  vertical: CategoryShowroomVertical;
}) {
  const items = await loadAreaItems(vertical);
  if (items.length === 0) return null;
  return <MainButtons content={content} vertical={vertical} />;
}

export async function ShowroomDeck({ vertical }: { vertical: CategoryShowroomVertical }) {
  const items = await loadAreaItems(vertical);
  if (items.length === 0) return null;
  return (
    <CategoryShowroomDeck items={items} surface={`showroom:${vertical}`} frontKey={vertical} />
  );
}

/**
 * An area page's welcome for a first-time visitor: where they are, what they
 * will find and what they can do, over a slowly moving scene of the area. The
 * swiping showroom stays on the home page.
 */
export function CategoryShowroom({ vertical }: { vertical: CategoryShowroomVertical }) {
  const content = CATEGORY_SHOWROOMS[vertical];
  preloadShowroomBackground(content.background);
  return (
    <CategoryShowroomLayout
      vertical={vertical}
      feedSource={feedSourceAttribute({ kind: "rail", label: content.eyebrow, wrap: true })}
      chips={<Chips content={content} vertical={vertical} />}
      actions={<Actions content={content} vertical={vertical} />}
      // The smaller home showroom; its room is kept while it loads.
      deck={
        <Suspense fallback={<div className="category-deck" />}>
          <ShowroomDeck vertical={vertical} />
        </Suspense>
      }
    />
  );
}
