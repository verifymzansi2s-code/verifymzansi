"use client";

import Link from "next/link";
import { useMemo, useSyncExternalStore } from "react";
import { Bookmark, Trash2 } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { ToastAction } from "@/components/ui/toast";
import { refFromHref } from "@/lib/feed/refs";
import { cn } from "@/lib/utils";

const KEY = "verifymzansi.bookmarks.v1";
const CHANGE = "vm-bookmarks-change";
type Post = { href: string; title: string };
function isPost(href: string) {
  return (
    href.startsWith("/") && !href.includes("?") && !href.includes("#") && refFromHref(href) !== null
  );
}
function read() {
  try {
    return window.localStorage.getItem(KEY) ?? "[]";
  } catch {
    return null;
  }
}
function decode(raw: string | null) {
  if (raw === null) return null;
  try {
    const list: unknown = JSON.parse(raw);
    if (!Array.isArray(list)) return null;
    return list.filter(
      (v): v is Post =>
        v && typeof v.href === "string" && isPost(v.href) && typeof v.title === "string"
    );
  } catch {
    return null;
  }
}
function subscribe(update: () => void) {
  window.addEventListener(CHANGE, update);
  window.addEventListener("storage", update);
  window.addEventListener("pageshow", update);
  return () => {
    window.removeEventListener(CHANGE, update);
    window.removeEventListener("storage", update);
    window.removeEventListener("pageshow", update);
  };
}
function useBookmarks() {
  const raw = useSyncExternalStore<string | null | undefined>(subscribe, read, () => undefined);
  return useMemo(() => (raw === undefined ? undefined : decode(raw)), [raw]);
}

function save(post: Post, adding: boolean) {
  const posts = decode(read());
  try {
    if (posts === null || !isPost(post.href)) throw new Error("Unavailable");
    const other = posts.filter((p) => p.href !== post.href);
    if (adding) other.unshift(post);
    if (other.length) window.localStorage.setItem(KEY, JSON.stringify(other));
    else window.localStorage.removeItem(KEY);
    window.dispatchEvent(new Event(CHANGE));
  } catch {
    toast({
      variant: "destructive",
      title: "Couldn’t update bookmarks",
      description: "Check that your browser allows site storage and has space available.",
    });
    return;
  }
  if (adding) {
    toast({
      title: "Saved to this browser",
      action: (
        <ToastAction altText="View bookmarks" asChild>
          <Link prefetch={false} href="/bookmarks">
            View bookmarks
          </Link>
        </ToastAction>
      ),
    });
  } else {
    toast({
      title: "Bookmark removed",
      action: (
        <ToastAction altText="Restore bookmark" onClick={() => save(post, true)}>
          Undo
        </ToastAction>
      ),
    });
  }
}

export function BookmarkButton({
  href,
  title,
  className,
  iconClass,
  labelClass,
}: {
  href: string;
  title: string;
  className?: string;
  iconClass?: string;
  labelClass?: string;
}) {
  const posts = useBookmarks();
  const clean = href.split(/[?#]/)[0]!.replace(/\/$/, "");
  const marked = posts?.some((p) => p.href === clean) ?? false;
  if (!isPost(clean)) return null;
  return (
    <button
      type="button"
      aria-label={marked ? "Remove bookmark" : "Bookmark this post"}
      aria-pressed={marked}
      className={cn(
        "inline-flex min-h-11 items-center justify-center gap-1 rounded-lg text-sm font-medium focus-visible:ring-2 focus-visible:ring-ring",
        className
      )}
      onClick={() => save({ href: clean, title }, !marked)}
    >
      <span className={iconClass}>
        <Bookmark size={18} fill={marked ? "currentColor" : "none"} aria-hidden="true" />
      </span>
      <span className={labelClass}>{marked ? "Saved" : "Save"}</span>
    </button>
  );
}

export function BookmarkList() {
  const posts = useBookmarks();
  if (posts === undefined) return <p role="status">Loading bookmarks…</p>;
  if (posts === null)
    return (
      <p role="alert">Bookmarks are unavailable. Check your browser’s site storage settings.</p>
    );
  if (!posts.length)
    return (
      <div className="rounded-2xl border p-6">
        <Bookmark aria-hidden="true" className="mb-3 text-link" />
        <h2 className="text-lg font-semibold">No bookmarks yet</h2>
        <p className="mt-1 text-muted-foreground">
          Open a post and tap Save to find it here later.
        </p>
        <Link
          href="/video-mode"
          prefetch={false}
          className="mt-3 inline-flex min-h-11 items-center font-semibold text-link"
        >
          Watch videos →
        </Link>
      </div>
    );
  return (
    <ul className="divide-y divide-border">
      {posts.map((post) => (
        <li key={post.href} className="flex items-center justify-between gap-4 py-4">
          <Link
            className="min-w-0 flex-1 break-words font-semibold hover:text-link hover:underline"
            href={post.href}
            prefetch={false}
          >
            <span className="block text-sm font-normal text-muted-foreground">
              {post.href.startsWith("/listing/")
                ? "Mzansi Market"
                : post.href.startsWith("/mzansi-business/")
                  ? "Mzansi Business"
                  : "Tourism & Events"}
            </span>
            {post.title}
          </Link>
          <button
            type="button"
            className="flex min-h-11 shrink-0 items-center gap-1 rounded-full px-3 text-sm text-muted-foreground hover:bg-muted hover:text-foreground"
            aria-label={"Remove bookmark for " + post.title}
            onClick={() => save(post, false)}
          >
            <Trash2 size={16} aria-hidden="true" />
            Remove
          </button>
        </li>
      ))}
    </ul>
  );
}
