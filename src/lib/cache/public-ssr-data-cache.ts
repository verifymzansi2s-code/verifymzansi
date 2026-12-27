import "server-only";

import { isPlaywrightTestMode } from "@/lib/supabase/playwright-mode";
import {
  canonicalCacheOrigin,
  defaultWorkerCache,
  syncWorkerWaitUntil,
  type EdgeCacheStore,
  type EdgeWaitUntilFn,
} from "./worker-edge-cache";

type DeletableEdgeCacheStore = EdgeCacheStore & {
  delete?: (request: RequestInfo | URL) => Promise<boolean>;
};

export interface PublicEdgeDataCacheOptions<T> {
  ttlSeconds: number;
  shouldCache?: (value: T) => boolean;
  cache?: DeletableEdgeCacheStore | null;
  waitUntil?: EdgeWaitUntilFn | null;
}

const MAX_EDGE_DATA_BYTES = 256 * 1024;
const CACHE_PATH_PREFIX = "/__internal/public-ssr-cache/v1/";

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

  const requestKey = buildDataCacheKey(cacheKey);
  try {
    const hit = await cache.match(requestKey);
    if (hit && hit.ok) {
      const envelope = (await hit.json()) as { v?: unknown; exp?: unknown; data?: T } | null;
      if (
        envelope &&
        envelope.v === 1 &&
        typeof envelope.exp === "number" &&
        Date.now() < envelope.exp &&
        "data" in envelope
      ) {
        return envelope.data as T;
      }
    }
  } catch {
    // Cache read/parse errors must never break public page rendering.
  }

  const value = await produce();
  const allowed = options.shouldCache
    ? options.shouldCache(value)
    : value !== null && value !== undefined;
  if (!allowed) return value;

  const ttl = Math.max(1, Math.floor(options.ttlSeconds));
  let serialized: string;
  try {
    serialized = JSON.stringify({ v: 1, exp: Date.now() + ttl * 1000, data: value });
  } catch {
    return value;
  }
  const bytes = new TextEncoder().encode(serialized);
  if (bytes.byteLength > MAX_EDGE_DATA_BYTES) return value;

  const toStore = new Response(bytes, {
    status: 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": `public, s-maxage=${ttl}, max-age=${ttl}`,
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
 * post is deleted on this isolate).
 */
export function invalidatePublicEdgeDataCache(
  cacheKey: string,
  options: { cache?: DeletableEdgeCacheStore | null; waitUntil?: EdgeWaitUntilFn | null } = {}
): void {
  const cache =
    options.cache !== undefined
      ? options.cache
      : (defaultWorkerCache() as DeletableEdgeCacheStore | null);
  if (!cache || typeof cache.delete !== "function") return;
  const delPromise = cache.delete(buildDataCacheKey(cacheKey)).catch(() => false);
  const waitUntil = options.waitUntil !== undefined ? options.waitUntil : syncWorkerWaitUntil();
  if (waitUntil) waitUntil(delPromise);
  else void delPromise;
}
