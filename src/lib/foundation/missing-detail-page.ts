import "server-only";
import type { DetailPage } from "@/lib/routing/detail-pages";
import { readFoundationPublicOrganisation } from "./organisations";
import { readFoundationPublicPost } from "./public-post";
import {
  invalidatePublicEdgeDataCache,
  withPublicEdgeDataCache,
} from "@/lib/cache/public-ssr-data-cache";
import { perServerCopy, withDataAge } from "@/lib/cache/public-data-age";
import { foundationServerPublicApi } from "./server-public";

/**
 * Whether a well-formed detail address names nothing, read before the page
 * renders so the proxy can answer a real 404 (the page's own notFound() comes
 * after streaming has sent 200). Narrow on purpose:
 *
 * - true only when the read succeeded and found nothing the page would show
 *   (no public post of that page's kinds, no listed organisation). The page
 *   still makes its own, finer check.
 * - false when a read fails or is slow: the page renders as before.
 * - answers that a post or organisation exists are kept for a minute, counted
 *   from the database read, so a busy post costs one extra read a minute, not
 *   one per view. A post that leaves the site through this server is forgotten
 *   at once (forget-public-post.ts); elsewhere its page shows the "not
 *   available" design with 200 until the answer expires. Missing answers are
 *   not kept: a new post is found at once.
 */
export interface MissingDetailPageReads {
  postKind(id: string): Promise<"listing" | "business" | "event" | null>;
  organisationListed(slug: string): Promise<boolean>;
}

const ANSWER_TTL_MS = 60_000;
const MAX_REMEMBERED = 1_000;
const READ_TIMEOUT_MS = 1_500;

const POST_PAGE_KINDS: Record<"listing" | "business" | "tourism", readonly string[]> = {
  listing: ["listing"],
  business: ["business"],
  // A tourism address shows a tourism business or an event.
  tourism: ["business", "event"],
};

const remembered = perServerCopy(
  "detail-pages",
  () => new Map<string, { value: string; until: number }>()
);

const defaultReads: MissingDetailPageReads = {
  async postKind(id) {
    return (
      (
        await readFoundationPublicPost(foundationServerPublicApi({ timeoutMs: READ_TIMEOUT_MS }), {
          id,
        })
      )?.kind ?? null
    );
  },
  async organisationListed(slug) {
    return (
      (await readFoundationPublicOrganisation(
        foundationServerPublicApi({ timeoutMs: READ_TIMEOUT_MS }),
        { slug }
      )) !== null
    );
  },
};

function withinTimeout<T>(read: () => Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return Promise.race([
    read(),
    new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("Detail page read timed out")), READ_TIMEOUT_MS);
    }),
  ]).finally(() => clearTimeout(timer));
}

function recall(key: string, at: number): string | null {
  const entry = remembered.get(key);
  if (!entry) return null;
  if (entry.until > at) return entry.value;
  remembered.delete(key);
  return null;
}

function remember(key: string, value: string, at: number) {
  remembered.delete(key);
  if (remembered.size >= MAX_REMEMBERED) {
    const oldest = remembered.keys().next().value;
    if (oldest !== undefined) remembered.delete(oldest);
  }
  remembered.set(key, { value, until: at + ANSWER_TTL_MS });
}

export async function isMissingDetailPage(
  page: DetailPage,
  reads: MissingDetailPageReads = defaultReads,
  now: () => number = Date.now
): Promise<boolean> {
  const useEdgeCache = reads === defaultReads;
  try {
    if (page.area === "organisation") {
      const key = `organisation:${page.slug}`;
      if (recall(key, now())) return false;
      const startedAt = now();
      const read = () => withinTimeout(() => reads.organisationListed(page.slug));
      const { value: listed, readAt } = useEdgeCache
        ? await withDataAge(ANSWER_TTL_MS, () =>
            withPublicEdgeDataCache(`detail-exists:${key}`, read, {
              ttlSeconds: 60,
              shouldCache: (v) => v === true,
            })
          )
        : { value: await read(), readAt: startedAt };
      if (listed) remember(key, "listed", readAt);
      return !listed;
    }

    const idLower = page.id.toLowerCase();
    const key = `post:${idLower}`;
    let kind = recall(key, now());
    if (kind === null) {
      const startedAt = now();
      const read = () => withinTimeout(() => reads.postKind(page.id));
      const answer = useEdgeCache
        ? await withDataAge(ANSWER_TTL_MS, () =>
            withPublicEdgeDataCache(`detail-exists:${key}`, read, {
              ttlSeconds: 60,
              shouldCache: (v) => v !== null,
            })
          )
        : { value: await read(), readAt: startedAt };
      kind = answer.value;
      if (kind === null) return true;
      remember(key, kind, answer.readAt);
    }
    return !POST_PAGE_KINDS[page.area].includes(kind);
  } catch {
    return false;
  }
}

/** Forgets that a post exists, so its address answers 404 at once here rather
 * than after the minute. Use forgetPublicPost, which clears every layer. */
export async function forgetDetailPagePost(id: string) {
  const idLower = id.toLowerCase();
  await Promise.all(
    [
      `detail-exists:post:${idLower}`,
      `public-detail:totals|${idLower}`,
      `public-detail:plain|${idLower}`,
      `public-seen:${idLower}`,
      `public-stickers:plain|${idLower}`,
      `public-stickers:expiry|${idLower}`,
      `public-storefront:${idLower}`,
      `public-storefront-seller:${idLower}`,
      `public-affiliations:${idLower}`,
    ].map((key) => invalidatePublicEdgeDataCache(key))
  );
  // Last, so a visit meanwhile cannot refill it from an entry not yet cleared.
  remembered.delete(`post:${idLower}`);
}

/** Tests only: forget remembered answers. */
export function forgetMissingDetailPageAnswers() {
  remembered.clear();
}
