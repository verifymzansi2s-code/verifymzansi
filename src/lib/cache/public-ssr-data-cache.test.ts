/** @vitest-environment node */
import { afterEach, describe, expect, it, vi } from "vitest";
import { invalidatePublicEdgeDataCache, withPublicEdgeDataCache } from "./public-ssr-data-cache";

function memoryCache() {
  const store = new Map<string, Response>();
  return {
    store,
    match: vi.fn(async (req: RequestInfo | URL) => {
      const key = typeof req === "string" ? req : req instanceof URL ? req.href : req.url;
      const found = store.get(key);
      return found ? found.clone() : undefined;
    }),
    put: vi.fn(async (req: RequestInfo | URL, res: Response) => {
      const key = typeof req === "string" ? req : req instanceof URL ? req.href : req.url;
      store.set(key, res.clone());
    }),
    delete: vi.fn(async (req: RequestInfo | URL) => {
      const key = typeof req === "string" ? req : req instanceof URL ? req.href : req.url;
      return store.delete(key);
    }),
  };
}

describe("withPublicEdgeDataCache", () => {
  afterEach(() => {
    delete process.env.PLAYWRIGHT_TEST_MODE;
    vi.restoreAllMocks();
  });

  it("caches public data across cold calls and avoids repeat origin reads", async () => {
    const cache = memoryCache();
    const produce = vi.fn(async () => ({ items: ["a", "b"] }));

    const first = await withPublicEdgeDataCache("showroom:home", produce, {
      ttlSeconds: 60,
      cache,
      waitUntil: null,
    });
    const second = await withPublicEdgeDataCache("showroom:home", produce, {
      ttlSeconds: 60,
      cache,
      waitUntil: null,
    });

    expect(first).toEqual({ items: ["a", "b"] });
    expect(second).toEqual({ items: ["a", "b"] });
    expect(produce).toHaveBeenCalledTimes(1);
    expect(cache.put).toHaveBeenCalledTimes(1);
  });

  it("never caches null or values rejected by shouldCache", async () => {
    const cache = memoryCache();
    const produceNull = vi.fn(async () => null);
    await withPublicEdgeDataCache("post:missing", produceNull, {
      ttlSeconds: 30,
      cache,
      waitUntil: null,
    });
    expect(cache.put).not.toHaveBeenCalled();

    const produceEmpty = vi.fn(async () => [] as string[]);
    await withPublicEdgeDataCache("orgs:empty", produceEmpty, {
      ttlSeconds: 30,
      shouldCache: (v) => v.length > 0,
      cache,
      waitUntil: null,
    });
    expect(cache.put).not.toHaveBeenCalled();
  });

  it("caches legitimate null results when shouldCache allows them", async () => {
    const cache = memoryCache();
    const produceNull = vi.fn(async () => null);
    const first = await withPublicEdgeDataCache("public-storefront:none", produceNull, {
      ttlSeconds: 30,
      shouldCache: () => true,
      cache,
      waitUntil: null,
    });
    const second = await withPublicEdgeDataCache("public-storefront:none", produceNull, {
      ttlSeconds: 30,
      shouldCache: () => true,
      cache,
      waitUntil: null,
    });
    expect(first).toBeNull();
    expect(second).toBeNull();
    expect(produceNull).toHaveBeenCalledTimes(1);
    expect(cache.put).toHaveBeenCalledTimes(1);
  });

  it("bypasses cache in Playwright test mode", async () => {
    process.env.PLAYWRIGHT_TEST_MODE = "1";
    const cache = memoryCache();
    const produce = vi.fn(async () => ({ ok: true }));
    await withPublicEdgeDataCache("showroom:home", produce, {
      ttlSeconds: 60,
      cache,
      waitUntil: null,
    });
    await withPublicEdgeDataCache("showroom:home", produce, {
      ttlSeconds: 60,
      cache,
      waitUntil: null,
    });
    expect(produce).toHaveBeenCalledTimes(2);
    expect(cache.match).not.toHaveBeenCalled();
  });

  it("falls through transparently when cache.match or cache.put throws", async () => {
    const broken = {
      match: vi.fn(async () => {
        throw new Error("cache down");
      }),
      put: vi.fn(async () => {
        throw new Error("cache write failed");
      }),
    };
    const result = await withPublicEdgeDataCache("k", async () => ({ id: 1 }), {
      ttlSeconds: 30,
      cache: broken,
      waitUntil: null,
    });
    expect(result).toEqual({ id: 1 });
  });

  it("invalidates stored entries cleanly", async () => {
    const cache = memoryCache();
    await withPublicEdgeDataCache("post:abc", async () => ({ id: "abc" }), {
      ttlSeconds: 30,
      cache,
      waitUntil: null,
    });
    expect(cache.store.size).toBe(1);
    invalidatePublicEdgeDataCache("post:abc", { cache, waitUntil: null });
    await Promise.resolve();
    expect(cache.delete).toHaveBeenCalledTimes(1);
    expect(cache.store.size).toBe(0);
  });

  it("ignores expired entries even if the underlying cache retained them past TTL", async () => {
    const cache = memoryCache();
    const expiredBody = JSON.stringify({
      v: 2,
      readAt: Date.now() - 31_000,
      data: { stale: true },
    });
    await cache.put(
      new Request("https://verifymzansi.com/__internal/public-ssr-cache/v2/stale-key"),
      new Response(expiredBody, {
        status: 200,
        headers: { "Content-Type": "application/json" },
      })
    );
    const produce = vi.fn(async () => ({ stale: false }));
    const res = await withPublicEdgeDataCache("stale-key", produce, {
      ttlSeconds: 30,
      cache,
      waitUntil: null,
    });
    expect(res).toEqual({ stale: false });
    expect(produce).toHaveBeenCalledTimes(1);
  });
});
