"use client";

import Link from "next/link";
import { useMemo, useSyncExternalStore } from "react";
import { Bookmark } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { refFromHref } from "@/lib/feed/refs";
import { cn } from "@/lib/utils";

/**
 * Bookmarks live in this browser only: no account, no server copy. Separate
 * from likes, which are counted on the post.
 */
const KEY = "verifymzansi.bookmarks.v1";
const CHANGE = "vm-bookmarks-change";
export type BookmarkedPost = { href: string; title: string };

function isPost(href: string) {
  return (
    href.startsWith("/") && !href.includes("?") && !href.includes("#") && refFromHref(href) !== null
  );
}

/** Null when the browser blocks site storage. */
function read(): string | null {
  try {
    return window.localStorage.getItem(KEY) ?? "[]";
  } catch {
    return null;
  }
}

/** Damaged entries are skipped, so one bad value never hides the rest. */
function decode(raw: string | null): BookmarkedPost[] | null {
  if (raw === null) return null;
  let list: unknown;
  try {
    list = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  return list.filter(
    (v): v is BookmarkedPost =>
      Boolean(v) &&
      typeof v.href === "string" &&
      typeof v.title === "string" &&
      isPost(v.href) &&
      !seen.has(v.href) &&
      Boolean(seen.add(v.href))
  );
}

function subscribe(update: () => void) {
  const events = [CHANGE, "storage", "pageshow"];
  events.forEach((name) => window.addEventListener(name, update));
  return () => events.forEach((name) => window.removeEventListener(name, update));
}

/** Undefined while the page loads; null when storage is blocked. */
export function useBookmarks() {
  const raw = useSyncExternalStore<string | null | undefined>(subscribe, read, () => undefined);
  return useMemo(() => (raw === undefined ? undefined : decode(raw)), [raw]);
}

/** Applies one change to the stored list; tells the visitor when it did not work. */
function change(edit: (posts: BookmarkedPost[]) => BookmarkedPost[]): boolean {
  try {
    const posts = decode(read());
    if (posts === null) throw new Error("Storage unavailable");
    const next = edit(posts);
    if (next.length) window.localStorage.setItem(KEY, JSON.stringify(next));
    else window.localStorage.removeItem(KEY);
    window.dispatchEvent(new Event(CHANGE));
    return true;
  } catch {
    toast({
      variant: "destructive",
      title: "Couldn’t update your bookmarks",
      description: "Your browser is blocking site storage, or it is full.",
    });
    return false;
  }
}

function addBookmark(post: BookmarkedPost) {
  if (!change((posts) => [post, ...posts.filter((p) => p.href !== post.href)])) return;
  toast({
    title: "Bookmark saved in this browser",
    action: (
      <ToastAction altText="View bookmarks" asChild>
        <Link prefetch={false} href="/bookmarks">
          View bookmarks
        </Link>
      </ToastAction>
    ),
  });
}

/** Removes the posts, with an Undo that puts each one back where it was. */
export function removeBookmarks(hrefs: readonly string[]) {
  const before = decode(read()) ?? [];
  const removed = before.filter((post) => hrefs.includes(post.href));
  if (!change((posts) => posts.filter((post) => !hrefs.includes(post.href)))) return;
  toast({
    title: removed.length > 1 ? `${removed.length} bookmarks removed` : "Bookmark removed",
    action: (
      <ToastAction
        altText="Undo and restore"
        onClick={() =>
          change((now) => {
            const next = now.filter((post) => !hrefs.includes(post.href));
            // In their old order, so each index is right when its turn comes.
            for (const post of removed) next.splice(before.indexOf(post), 0, post);
            return next;
          })
        }
      >
        Undo
      </ToastAction>
    ),
  });
}

export function BookmarkButton({
  href,
  title,
  className,
  iconClass,
  labelClass,
  tabIndex,
}: {
  href: string;
  title: string;
  className?: string;
  iconClass?: string;
  labelClass?: string;
  tabIndex?: number;
}) {
  const posts = useBookmarks();
  const clean = href.split(/[?#]/)[0]!.replace(/\/$/, "");
  const marked = posts?.some((p) => p.href === clean) ?? false;
  if (!isPost(clean)) return null;
  return (
    <button
      type="button"
      aria-label="Bookmark this post"
      aria-pressed={marked}
      tabIndex={tabIndex}
      className={cn(
        "inline-flex min-h-11 items-center justify-center gap-1 rounded-lg text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring",
        className
      )}
      onClick={() => (marked ? removeBookmarks([clean]) : addBookmark({ href: clean, title }))}
    >
      <span className={iconClass}>
        <Bookmark size={18} fill={marked ? "currentColor" : "none"} aria-hidden="true" />
      </span>
      <span className={labelClass} aria-hidden="true">
        {marked ? "Saved" : "Save"}
      </span>
    </button>
  );
}
