import "server-only";

import { NextResponse } from "next/server";
import { isPlaywrightTestMode } from "@/lib/supabase/playwright-mode";
import {
  canonicalCacheOrigin,
  defaultWorkerCache,
  syncWorkerWaitUntil,
  type EdgeCacheStore,
  type EdgeWaitUntilFn,
} from "./worker-edge-cache";
import { withDataAge } from "./public-data-age";

export interface PublicApiEdgeCacheOptions {
  cache?: EdgeCacheStore | null;
  waitUntil?: EdgeWaitUntilFn | null;
  /** The only query parameters the route reads; others leave the key unchanged. */
  params?: readonly string[];
}

const MAX_EDGE_CACHE_BYTES = 512 * 1024;
/** When the stored answer stops being served here (milliseconds). */
const FRESH_UNTIL_HEADER = "x-public-fresh-until";

/** The seconds a shared cache may keep the answer: s-maxage, else max-age. */
function sharedMaxAge(cacheControl: string): number | null {
  const seconds =
    /(?:^|[\s,])s-maxage=(\d+)/i.exec(cacheControl)?.[1] ??
    /(?:^|[\s,])max-age=(\d+)/i.exec(cacheControl)?.[1];
  return seconds === undefined ? null : Number(seconds);
}

/**
 * The route's policy with no time in it above the data's remaining seconds, so
 * a browser counts from when the data was read too. Stale reuse adds at most
 * the same again: a list is at most twice the shared max age old.
 */
function cappedPolicy(cacheControl: string, msLeft: number): string {
  const most = Math.max(0, Math.floor(msLeft / 1000));
  return cacheControl.replace(
    /(max-age|s-maxage|stale-while-revalidate)=(\d+)/gi,
    (_all, name: string, seconds: string) => `${name}=${Math.min(Number(seconds), most)}`
  );
}

function buildPublicApiCacheKey(request: Request, params?: readonly string[]): Request | null {
  if (request.method !== "GET") return null;
  let url: URL;
  try {
    url = new URL(request.url);
  } catch {
    return null;
  }
  // Ordered by name only. A repeated name keeps its values in the order sent:
  // the routes read the first (or last) one, so another order is another answer.
  const sorted = [...url.searchParams.entries()]
    .filter(([key]) => !params || params.includes(key))
    .sort(([a], [b]) => (a === b ? 0 : a < b ? -1 : 1));
  const canonicalSearch = new URLSearchParams(sorted).toString();
  const suffix = canonicalSearch ? `?${canonicalSearch}` : "";
  const origin = canonicalCacheOrigin(
    url.origin !== "null" ? url.origin : "https://verifymzansi.com"
  );
  return new Request(`${origin}/__internal/public-api-cache/v2${url.pathname}${suffix}`, {
    method: "GET",
  });
}

/**
 * Wraps a strictly anonymous, public, read-only GET route handler with
 * Cloudflare's `caches.default` edge cache using a canonical zone-origin key.
 *
 * Safety invariants:
 * - Only GET requests outside Playwright test mode use the cache.
 * - Only HTTP 200 responses explicitly marked `Cache-Control: public, ...`
 *   with no `Set-Cookie` header are stored.
 * - The route's shared max age counts from when its data was read, not from when
 *   the answer was stored (public-data-age.ts).
 * - Outside Cloudflare Workers (Node, Vitest, local dev), passes through with
 *   zero overhead.
 */
export async function withPublicApiEdgeCache<T extends Response>(
  request: Request,
  produce: () => Promise<T>,
  options: PublicApiEdgeCacheOptions = {}
): Promise<T | NextResponse> {
  if (isPlaywrightTestMode()) return produce();
  const cache = options.cache !== undefined ? options.cache : defaultWorkerCache();
  if (!cache) return produce();

  const cacheKey = buildPublicApiCacheKey(request, options.params);
  if (!cacheKey) return produce();

  try {
    const hit = await cache.match(cacheKey);
    const hitFreshUntil = Number(hit?.headers.get(FRESH_UNTIL_HEADER) ?? Number.NaN);
    if (hit && Date.now() < hitFreshUntil) {
      const headers = new Headers(hit.headers);
      headers.delete(FRESH_UNTIL_HEADER);
      // Restore the route's original Cache-Control so Cloudflare's zone-level
      // default Browser Cache TTL (e.g. 14400s) cannot inflate short browser max-age.
      const originCacheControl = headers.get("x-origin-cache-control");
      if (originCacheControl) {
        headers.set("Cache-Control", cappedPolicy(originCacheControl, hitFreshUntil - Date.now()));
        headers.delete("x-origin-cache-control");
      }
      headers.set("X-Public-Edge-Cache", "HIT");
      return new NextResponse(hit.body, { status: hit.status, headers });
    }
  } catch {
    // Cache read errors must never break a live response.
  }

  const { value: response, readAt } = await withDataAge(Infinity, produce);
  const cacheControl = response.headers.get("cache-control") ?? "";
  if (
    response.status !== 200 ||
    !cacheControl.toLowerCase().startsWith("public,") ||
    response.headers.has("set-cookie")
  ) {
    return response;
  }

  const maxAge = sharedMaxAge(cacheControl);
  if (maxAge === null) return response;
  const freshUntil = readAt + maxAge * 1000;
  const secondsLeft = Math.ceil((freshUntil - Date.now()) / 1000);
  // Before any early return: also an answer that is not stored counts from the read.
  const outgoing = cappedPolicy(cacheControl, freshUntil - Date.now());
  if (secondsLeft <= 0) {
    response.headers.set("Cache-Control", outgoing);
    return response;
  }

  const contentLength = Number(response.headers.get("content-length") ?? "0");
  if (contentLength > MAX_EDGE_CACHE_BYTES) {
    response.headers.set("Cache-Control", outgoing);
    return response;
  }

  const storeClone = response.clone();
  response.headers.set("Cache-Control", outgoing);
  const putPromise = (async () => {
    const bytes = await storeClone.arrayBuffer();
    if (bytes.byteLength > MAX_EDGE_CACHE_BYTES) {
      return;
    }
    const storeHeaders = new Headers(storeClone.headers);
    storeHeaders.delete("set-cookie");
    storeHeaders.set("x-origin-cache-control", cacheControl);
    storeHeaders.set("Cache-Control", `public, max-age=${secondsLeft}`);
    storeHeaders.set(FRESH_UNTIL_HEADER, String(freshUntil));
    storeHeaders.set("content-length", String(bytes.byteLength));
    const toStore = new Response(bytes, {
      status: storeClone.status,
      headers: storeHeaders,
    });
    await cache.put(cacheKey, toStore);
  })().catch(() => {
    // Cache write errors must never break a live response.
  });
  const waitUntil = options.waitUntil !== undefined ? options.waitUntil : syncWorkerWaitUntil();
  if (waitUntil) waitUntil(putPromise);
  else await putPromise;

  response.headers.set("X-Public-Edge-Cache", "MISS");
  return response;
}
