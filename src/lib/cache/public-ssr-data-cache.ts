import "server-only";

import { isPlaywrightTestMode } from "@/lib/supabase/playwright-mode";
import {
  canonicalCacheOrigin,
  defaultWorkerCache,
  syncWorkerWaitUntil,
  type DeletableEdgeCacheStore,
  type EdgeWaitUntilFn,
} from "./worker-edge-cache";
import { isFreshEnough, noteDataReadAt, withDataAge } from "./public-data-age";

export interface PublicEdgeDataCacheOptions<T> {
  ttlSeconds: number;
  shouldCache?: (value: T) => boolean;
  cache?: DeletableEdgeCacheStore | null;
  waitUntil?: EdgeWaitUntilFn | null;
}

const MAX_EDGE_DATA_BYTES = 256 * 1024;
const CACHE_PATH_PREFIX = "/__internal/public-ssr-cache/v2/";

function buildDataCacheKey(cacheKey: string): Request {
  const origin = canonicalCacheOrigin("https://verifymzansi.com");
  return new Request(`${origin}${CACHE_PATH_PREFIX}${encodeURIComponent(cacheKey)}`, {
    method: "GET",
  });
}

/**
 * Caches strictly anonymous, public, JSON-serializable server-read payloads
 * inside Cloudflare Workers' free `caches.default` edge cache so cold isolates
 * in the same datacenter reuse recent public data without waiting on the
 * London database. HTML responses continue to render fresh per-request CSP
 * nonces and CSRF tokens untouched.
 *
 * `ttlSeconds` counts from when the data was read from the database, not from
 * when it was stored here (see public-data-age.ts), so this cache never adds
 * its time to that of the caches below it.
 *
 * Safety invariants:
 * - Never used for signed-in, session-scoped, or private data.
 * - Bypassed in Playwright test mode and outside Workers (Node/Vitest/local).
 * - Cache read/write errors fall through transparently to `produce()`.
 */
export async function withPublicEdgeDataCache<T>(
  cacheKey: string,
  produce: () => Promise<T>,
  options: PublicEdgeDataCacheOptions<T>
): Promise<T> {
  if (isPlaywrightTestMode() || options.ttlSeconds <= 0) return produce();
  const cache = options.cache !== undefined ? options.cache : defaultWorkerCache();
  if (!cache) return produce();

  const ttl = Math.max(1, Math.floor(options.ttlSeconds));
  const requestKey = buildDataCacheKey(cacheKey);
  try {
    const hit = await cache.match(requestKey);
    if (hit && hit.ok) {
      const envelope = (await hit.json()) as {
        v?: unknown;
        readAt?: unknown;
        data?: T;
      } | null;
      if (
        envelope &&
        envelope.v === 2 &&
        typeof envelope.readAt === "number" &&
        isFreshEnough(envelope.readAt, ttl * 1000) &&
        "data" in envelope
      ) {
        noteDataReadAt(envelope.readAt);
        return envelope.data as T;
      }
    }
  } catch {
    // Cache read/parse errors must never break public page rendering.
  }

  const { value, readAt } = await withDataAge(ttl * 1000, produce);
  const allowed = options.shouldCache
    ? options.shouldCache(value)
    : value !== null && value !== undefined;
  if (!allowed) return value;

  const secondsLeft = Math.ceil((readAt + ttl * 1000 - Date.now()) / 1000);
  if (secondsLeft <= 0) return value;
  let serialized: string;
  try {
    serialized = JSON.stringify({ v: 2, readAt, data: value });
  } catch {
    return value;
  }
  const bytes = new TextEncoder().encode(serialized);
  if (bytes.byteLength > MAX_EDGE_DATA_BYTES) return value;

  const toStore = new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": `public, s-maxage=${secondsLeft}, max-age=${secondsLeft}`,
      "Content-Length": String(bytes.byteLength),
    },
  });

  const writePromise = cache.put(requestKey, toStore).catch(() => {
    // Cache write errors must never break public page rendering.
  });
  const waitUntil = options.waitUntil !== undefined ? options.waitUntil : syncWorkerWaitUntil();
  if (waitUntil) waitUntil(writePromise);
  else await writePromise;

  return value;
}

/**
 * Best-effort invalidation for a public edge-cached data entry (e.g. when a
 * post is deleted) in this data centre; elsewhere its age limit applies.
 * Resolves once it is gone, and never rejects.
 */
export function invalidatePublicEdgeDataCache(
  cacheKey: string,
  options: { cache?: DeletableEdgeCacheStore | null; waitUntil?: EdgeWaitUntilFn | null } = {}
): Promise<void> {
  const cache =
    options.cache !== undefined
      ? options.cache
      : (defaultWorkerCache() as DeletableEdgeCacheStore | null);
  if (!cache || typeof cache.delete !== "function") return Promise.resolve();
  const delPromise = cache.delete(buildDataCacheKey(cacheKey)).then(
    () => undefined,
    () => {
      // Best effort: an entry that could not be cleared keeps its age limit.
    }
  );
  const waitUntil = options.waitUntil !== undefined ? options.waitUntil : syncWorkerWaitUntil();
  if (waitUntil) waitUntil(delPromise);
  return delPromise;
}
