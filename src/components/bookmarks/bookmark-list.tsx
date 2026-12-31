"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { Bookmark, ImageOff, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { removeBookmarks, useBookmarks, type BookmarkedPost } from "./bookmarks";
import { encodeRef, refFromHref, refKey } from "@/lib/feed/refs";
import type { FeedSlide } from "@/lib/feed/types";

/** Posts shown at a time: there is no limit on how many can be saved. */
const PAGE = 20;
/** The most /api/feed/slides answers in one request. */
const PER_REQUEST = 4;

/** A post's public details; null once it is no longer public. */
type Details = Pick<FeedSlide, "title" | "media" | "headline"> | null;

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
  const asked = useRef(new Set<string>());
  useEffect(() => {
    const waiting = posts.filter((post) => !asked.current.has(post.href));
    waiting.forEach((post) => asked.current.add(post.href));
    for (let i = 0; i < waiting.length; i += PER_REQUEST) {
      const group = waiting.slice(i, i + PER_REQUEST);
      const refs = group.map((post) => encodeRef(refFromHref(post.href)!));
      void fetch(`/api/feed/slides?refs=${refs.join(",")}`)
        .then(async (response) => {
          if (!response.ok) return;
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
        .catch(() => undefined);
    }
  }, [posts]);
  return details;
}

function BookmarkRow({ post, details }: { post: BookmarkedPost; details?: Details }) {
  const ended = details === null;
  const cover = details?.media[0];
  const picture = cover?.kind === "photo" ? cover.url : cover?.poster;
  const title = details?.title ?? post.title;
  const facts = [
    details?.headline.figure?.value,
    details?.headline.meta.find((item) => item.icon === "location")?.text,
  ].filter(Boolean);

  const content = (
    <>
      <span className="relative flex h-20 w-20 shrink-0 items-center justify-center overflow-hidden rounded-xl bg-muted text-muted-foreground">
        {picture ? (
          <Image src={picture} alt="" fill sizes="80px" className="object-cover" />
        ) : ended ? (
          <ImageOff className="h-5 w-5" aria-hidden="true" />
        ) : (
          <Bookmark className="h-5 w-5" aria-hidden="true" />
        )}
      </span>
      <span className="min-w-0">
        <span className="block text-xs text-muted-foreground">{sectionName(post.href)}</span>
        <span className="line-clamp-2 break-words font-semibold group-hover:underline">
          {title}
        </span>
        <span className="mt-0.5 block min-h-5 truncate text-sm text-muted-foreground">
          {ended ? "This post has ended or was removed" : facts.join(" · ")}
        </span>
      </span>
    </>
  );
  const row = "group flex min-w-0 flex-1 items-center gap-4 rounded-xl";

  return (
    <li className="flex items-center gap-2 rounded-2xl border border-border/70 bg-card p-3 elev-xs">
      {ended ? (
        <div className={`${row} opacity-75`}>{content}</div>
      ) : (
        <Link
          href={post.href}
          prefetch={false}
          className={`${row} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring`}
        >
          {content}
        </Link>
      )}
      <button
        type="button"
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={`Remove bookmark: ${title}`}
        onClick={() => removeBookmarks([post.href])}
      >
        <Trash2 className="h-4 w-4" aria-hidden="true" />
      </button>
    </li>
  );
}

const NONE: readonly BookmarkedPost[] = [];

export function BookmarkList() {
  const posts = useBookmarks();
  const [shown, setShown] = useState(PAGE);
  const [visible, setVisible] = useState<readonly BookmarkedPost[]>(NONE);
  // Same rows, same list: a storage event that changed nothing asks for nothing.
  const next = posts?.slice(0, shown) ?? NONE;
  if (
    next.length !== visible.length ||
    next.some((post, index) => post.href !== visible[index]!.href)
  )
    setVisible(next);
  const details = useDetails(visible);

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
        {posts.length > 1 ? (
          <button
            type="button"
            className="min-h-11 rounded-sm font-semibold text-link underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            onClick={() => removeBookmarks(posts.map((post) => post.href))}
          >
            Remove all
          </button>
        ) : null}
      </div>
      <ul className="space-y-3">
        {posts.slice(0, shown).map((post) => (
          <BookmarkRow key={post.href} post={post} details={details.get(post.href)} />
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
