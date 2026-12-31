"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Bookmark, ImageOff, LayoutGrid, List, MapPin, Trash2 } from "lucide-react";
import { PosterCardShell } from "@/components/listings/poster-card-shell";
import { getUrgencyLabel } from "@/components/listings/promotion-card";
import { BusinessStickers } from "@/components/trust/business-stickers";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { removeBookmarks, useBookmarks, type BookmarkedPost } from "./bookmarks";
import { encodeRef, refFromHref, refKey } from "@/lib/feed/refs";
import { feedSourceAttribute } from "@/lib/feed/session";
import type { FeedSlide } from "@/lib/feed/types";
import { describeListingPrice } from "@/lib/presentation/listing-price";
import { formatSaShortDate } from "@/lib/utils/format";
import { cn } from "@/lib/utils";

/** Posts shown at a time: there is no limit on how many can be saved. */
const PAGE = 20;
/** The most /api/feed/slides answers in one request. */
const PER_REQUEST = 4;

/** A post's public details; null once it is no longer public. */
type Slide = Pick<
  FeedSlide,
  "id" | "kind" | "targetType" | "title" | "media" | "headline" | "owner" | "left"
>;
type Details = Slide | null;
type ViewMode = "cards" | "list";

function sectionName(href: string) {
  if (href.startsWith("/listing/")) return "Mzansi Market";
  return href.startsWith("/mzansi-business/") ? "Mzansi Business" : "Tourism & Events";
}

/**
 * The current picture, price and place of the posts on screen, from the same
 * public read the viewer uses. A failed request leaves the saved title only:
 * a post is called ended only when the server says so.
 */
function useDetails(posts: readonly BookmarkedPost[]) {
  const [details, setDetails] = useState<ReadonlyMap<string, Details>>(new Map());
  const [failed, setFailed] = useState<ReadonlySet<string>>(new Set());
  const asked = useRef(new Set<string>());
  useEffect(() => {
    const waiting = posts.filter((post) => !asked.current.has(post.href));
    waiting.forEach((post) => asked.current.add(post.href));
    for (let i = 0; i < waiting.length; i += PER_REQUEST) {
      const group = waiting.slice(i, i + PER_REQUEST);
      const refs = group.map((post) => encodeRef(refFromHref(post.href)!));
      const fail = () => setFailed((now) => new Set([...now, ...group.map((post) => post.href)]));
      void fetch(`/api/feed/slides?refs=${refs.join(",")}`)
        .then(async (response) => {
          if (!response.ok) return fail();
          const body = (await response.json()) as { slides: { ref: string; slide: Details }[] };
          const byRef = new Map(body.slides.map((row) => [row.ref, row.slide]));
          setDetails((now) => {
            const next = new Map(now);
            for (const post of group) {
              const slide = byRef.get(refKey(refFromHref(post.href)!));
              if (slide !== undefined) next.set(post.href, slide);
            }
            return next;
          });
        })
        .catch(fail);
    }
  }, [posts]);
  return { details, failed };
}

const NO_PRICE = describeListingPrice({ category: null, price_cents: null }).label;

/** The town only, as on the Market and Business cards ("Suburb, Town, Province"). */
function townOf(place: string | undefined) {
  const parts = place?.split(", ") ?? [];
  return parts.at(-2) ?? parts[0] ?? null;
}

/** The small line above the title, in the words the section's own cards use. */
function eyebrowOf({ kind, headline }: Slide) {
  if (kind === "listing") {
    const price = headline.figure;
    // Market cards stay quiet when an item has no price.
    if (!price || price.value === NO_PRICE) return null;
    return price.note === "Negotiable" ? `${price.value} · Neg` : price.value;
  }
  if (kind !== "event") return null;
  const { start, end } = headline.event ?? {};
  return (
    [
      start ? formatSaShortDate(start).toUpperCase() : null,
      headline.figure && headline.figure.value !== "Free entry" ? headline.figure.value : null,
      getUrgencyLabel(end, new Date()),
    ]
      .filter(Boolean)
      .join(" · ") || null
  );
}

/** The same card as on the Market, Business and Tourism & Events pages. */
function PostCard({ post, slide }: { post: BookmarkedPost; slide?: Slide }) {
  const cover = slide?.media[0];
  const place = slide?.headline.meta.find((item) => item.icon === "location")?.text;
  return (
    <PosterCardShell
      immersive
      cardVariant="showcase"
      fitStrategy="smart"
      href={post.href}
      title={slide?.title ?? post.title}
      viewTarget={slide ? { type: slide.targetType, id: slide.id } : undefined}
      mediaUrl={cover?.url}
      isVideo={cover?.kind === "video"}
      posterUrl={cover?.poster ?? cover?.url}
      eyebrow={slide ? eyebrowOf(slide) : null}
      location={townOf(place)}
      logoUrl={slide?.owner.logoUrl}
      badges={
        slide?.kind === "business" && slide.owner.stickers ? (
          <BusinessStickers
            state={{ ...slide.owner.stickers, idReviewed: false }}
            interactive={false}
          />
        ) : null
      }
    />
  );
}

/** Same frame as the card, for a post that is loading or has ended. */
function EmptyCard({ title }: { title?: string }) {
  if (title === undefined)
    return <Skeleton className="aspect-[9/16] w-full rounded-[20px]" aria-hidden="true" />;
  return (
    <div className="flex aspect-[9/16] w-full flex-col items-center justify-center gap-2 rounded-[20px] border border-dashed border-border bg-muted p-3 text-center">
      <ImageOff className="h-6 w-6 text-muted-foreground" aria-hidden="true" />
      <p className="line-clamp-3 break-words text-sm font-semibold">{title}</p>
      <p className="text-xs text-muted-foreground">This post has ended or was removed</p>
    </div>
  );
}

function RemoveButton({ post, title }: { post: BookmarkedPost; title: string }) {
  return (
    <button
      type="button"
      className="inline-flex min-h-11 items-center gap-1.5 rounded-sm text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      aria-label={`Remove bookmark: ${title}`}
      onClick={() => removeBookmarks([post.href])}
    >
      <Trash2 className="h-4 w-4" aria-hidden="true" />
      Remove
    </button>
  );
}

function BookmarkItem({
  post,
  details,
  failed,
  view,
}: {
  post: BookmarkedPost;
  details?: Details;
  failed: boolean;
  view: ViewMode;
}) {
  const title = details?.title ?? post.title;
  const card =
    details === null ? (
      <EmptyCard title={title} />
    ) : details || failed ? (
      <PostCard post={post} slide={details} />
    ) : (
      <EmptyCard />
    );

  if (view === "cards") {
    return (
      <li className="min-w-0">
        {/* The card fills its parent: without this box it would push Remove out of the cell. */}
        <div>{card}</div>
        <RemoveButton post={post} title={title} />
      </li>
    );
  }

  const facts = details?.headline;
  const place = facts?.meta.find((item) => item.icon === "location")?.text;
  const date = facts?.meta.find((item) => item.icon === "date")?.text;
  const about = details?.left.find((section) => section.type === "text");
  return (
    <li className="flex gap-4 rounded-3xl border border-border/70 bg-card p-3 elev-xs sm:gap-6 sm:p-4">
      <div className="w-32 shrink-0 self-start sm:w-44">{card}</div>
      <div className="flex min-w-0 flex-1 flex-col py-1">
        <p className="text-xs text-muted-foreground sm:text-sm">{sectionName(post.href)}</p>
        <h2 className="mt-0.5 line-clamp-3 break-words font-body text-base font-semibold sm:text-lg">
          {title}
        </h2>
        {facts?.figure ? (
          <p className="mt-1 font-semibold text-link">
            {facts.figure.value}
            {facts.figure.note ? (
              <span className="font-normal text-muted-foreground"> · {facts.figure.note}</span>
            ) : null}
          </p>
        ) : null}
        <div className="mt-1 space-y-1 text-sm text-muted-foreground">
          {place ? (
            <p className="flex items-start gap-1.5">
              <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              <span className="min-w-0 break-words">{place}</span>
            </p>
          ) : null}
          {date ? <p>{date}</p> : null}
          {facts?.chips.length ? <p>{facts.chips.join(" · ")}</p> : null}
        </div>
        {about?.type === "text" ? (
          <p className="mt-2 line-clamp-2 break-words text-sm leading-6 sm:line-clamp-4">
            {about.body}
          </p>
        ) : null}
        <div className="mt-auto flex flex-wrap items-center gap-x-5 pt-2">
          {details !== null ? (
            <Link
              href={post.href}
              prefetch={false}
              aria-label={`View post: ${title}`}
              className="inline-flex min-h-11 items-center rounded-sm text-sm font-semibold text-link underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              View post
            </Link>
          ) : null}
          <RemoveButton post={post} title={title} />
        </div>
      </div>
    </li>
  );
}

const VIEWS = [
  { mode: "cards", label: "Card view", icon: LayoutGrid },
  { mode: "list", label: "List view with details", icon: List },
] as const;

const NONE: readonly BookmarkedPost[] = [];

export function BookmarkList() {
  const posts = useBookmarks();
  const [shown, setShown] = useState(PAGE);
  const [view, setView] = useState<ViewMode>("cards");
  const [visible, setVisible] = useState<readonly BookmarkedPost[]>(NONE);
  // Same rows, same list: a storage event that changed nothing asks for nothing.
  const next = posts?.slice(0, shown) ?? NONE;
  if (
    next.length !== visible.length ||
    next.some((post, index) => post.href !== visible[index]!.href)
  )
    setVisible(next);
  const { details, failed } = useDetails(visible);

  if (posts === undefined) {
    return (
      <p role="status" className="min-h-40 text-muted-foreground">
        Loading bookmarks…
      </p>
    );
  }
  if (posts === null) {
    return (
      <div role="alert" className="rounded-2xl border border-border p-6">
        <h2 className="font-body text-lg font-semibold">Bookmarks are switched off</h2>
        <p className="mt-1 text-muted-foreground">
          Your browser is blocking site storage. Allow it for VerifyMzansi in your browser settings,
          or leave private browsing, then try again.
        </p>
      </div>
    );
  }
  if (posts.length === 0) {
    return (
      <div className="rounded-3xl border border-dashed border-border px-6 py-10 text-center">
        <span aria-hidden="true" className="empty-state-icon">
          <Bookmark className="h-6 w-6" />
        </span>
        <h2 className="mt-3 font-body text-lg font-semibold">No bookmarks yet</h2>
        <p className="mx-auto mt-1 max-w-sm text-muted-foreground">
          Open a post and tap Bookmark. It will be waiting here when you come back.
        </p>
        <Button asChild variant="trust-verified" className="mt-5 h-11 rounded-full px-6">
          <Link href="/search" prefetch={false}>
            Find something you like
          </Link>
        </Button>
      </div>
    );
  }
  return (
    <>
      <div className="mb-3 flex min-h-11 items-center justify-between gap-4 text-sm">
        <p className="text-muted-foreground" aria-live="polite">
          {posts.length} {posts.length === 1 ? "bookmark" : "bookmarks"}
        </p>
        <div className="flex items-center gap-4">
          {posts.length > 1 ? (
            <button
              type="button"
              className="min-h-11 rounded-sm font-semibold text-link underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
              onClick={() => removeBookmarks(posts.map((post) => post.href))}
            >
              Remove all
            </button>
          ) : null}
          {/* The Market page's switch. */}
          <div className="flex items-center gap-1 rounded-full border border-border/70 bg-muted/50 p-1 shadow-inner">
            {VIEWS.map(({ mode, label, icon: Icon }) => (
              <button
                key={mode}
                type="button"
                aria-label={label}
                aria-pressed={view === mode}
                className={cn(
                  "flex h-11 w-11 items-center justify-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring lg:h-8 lg:w-8",
                  view === mode
                    ? "bg-background text-link shadow-sm ring-1 ring-black/5"
                    : "text-muted-foreground hover:text-foreground"
                )}
                onClick={() => setView(mode)}
              >
                <Icon className="h-4 w-4" aria-hidden="true" />
              </button>
            ))}
          </div>
        </div>
      </div>
      <ul
        data-feed-source={feedSourceAttribute({ kind: "rail", label: "Bookmarks" })}
        className={
          view === "cards"
            ? "grid grid-cols-2 gap-x-3 gap-y-2 sm:gap-x-4 lg:grid-cols-4 lg:gap-x-5 xl:grid-cols-5"
            : "grid gap-3 lg:grid-cols-2 lg:gap-5"
        }
      >
        {posts.slice(0, shown).map((post) => (
          <BookmarkItem
            key={post.href}
            post={post}
            details={details.get(post.href)}
            failed={failed.has(post.href)}
            view={view}
          />
        ))}
      </ul>
      {posts.length > shown ? (
        <Button
          variant="outline"
          className="mt-5 h-11 w-full rounded-full"
          onClick={() => setShown((count) => count + PAGE)}
        >
          Show more
        </Button>
      ) : null}
    </>
  );
}
