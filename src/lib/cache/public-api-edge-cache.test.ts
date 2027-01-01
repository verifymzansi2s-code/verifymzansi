/** @vitest-environment node */
import { describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";
import { withPublicApiEdgeCache } from "./public-api-edge-cache";
import { noteDataReadAt } from "./public-data-age";

function memoryCache() {
  const entries = new Map<string, Response>();
  const match = vi.fn(async (request: RequestInfo | URL) => {
    const key =
      typeof request === "string" ? request : request instanceof URL ? request.href : request.url;
    const hit = entries.get(key);
    return hit ? hit.clone() : undefined;
  });
  const put = vi.fn(async (request: RequestInfo | URL, response: Response) => {
    const key =
      typeof request === "string" ? request : request instanceof URL ? request.href : request.url;
    entries.set(key, response.clone());
  });
  return { cache: { match, put }, match, put };
}

describe("withPublicApiEdgeCache", () => {
  it("caches public 200 responses under canonical sorted query keys", async () => {
    const { cache, put } = memoryCache();
    const produce = vi.fn(async () =>
      NextResponse.json(
        { items: [1] },
        { headers: { "Cache-Control": "public, max-age=15, s-maxage=30" } }
      )
    );

    const first = await withPublicApiEdgeCache(
      new Request("https://verifymzansi.com/api/listings?limit=24&page=1"),
      produce,
      { cache, waitUntil: null }
    );
    const second = await withPublicApiEdgeCache(
      new Request("https://verifymzansi.com/api/listings?page=1&limit=24"),
      produce,
      { cache, waitUntil: null }
    );

    expect(produce).toHaveBeenCalledTimes(1);
    expect(put).toHaveBeenCalledTimes(1);
    expect(first.headers.get("X-Public-Edge-Cache")).toBe("MISS");
    expect(second.headers.get("X-Public-Edge-Cache")).toBe("HIT");
    expect(await second.json()).toEqual({ items: [1] });
    expect((put.mock.calls[0]![0] as Request).url).toBe(
      "https://verifymzansi.com/__internal/public-api-cache/v2/api/listings?limit=24&page=1"
    );
  });

  it("restores the route's original Cache-Control even if caches.default inflates max-age", async () => {
    const store = new Map<string, Response>();
    const cache = {
      match: vi.fn(async (req: RequestInfo | URL) => {
        const key = typeof req === "string" ? req : req instanceof URL ? req.href : req.url;
        const hit = store.get(key);
        if (!hit) return undefined;
        // Simulate Cloudflare zone default Browser Cache TTL (14400s) rewriting Cache-Control.
        const inflatedHeaders = new Headers(hit.headers);
        inflatedHeaders.set("Cache-Control", "public, max-age=14400, s-maxage=30");
        return new Response(hit.clone().body, { status: hit.status, headers: inflatedHeaders });
      }),
      put: vi.fn(async (req: RequestInfo | URL, res: Response) => {
        const key = typeof req === "string" ? req : req instanceof URL ? req.href : req.url;
        store.set(key, res.clone());
      }),
    };

    const req = new Request("https://verifymzansi.com/api/listings?limit=4");
    const produce = async () =>
      NextResponse.json(
        { ok: true },
        {
          headers: {
            "Cache-Control": "public, max-age=15, s-maxage=30, stale-while-revalidate=60",
          },
        }
      );

    await withPublicApiEdgeCache(req, produce, { cache, waitUntil: null });
    const hit = await withPublicApiEdgeCache(req, produce, { cache, waitUntil: null });

    expect(hit.headers.get("X-Public-Edge-Cache")).toBe("HIT");
    expect(hit.headers.get("Cache-Control")).toMatch(
      /^public, max-age=15, s-maxage=(29|30), stale-while-revalidate=(29|30)$/
    );
    expect(hit.headers.has("X-Origin-Cache-Control")).toBe(false);
  });

  const answer = async (request: Request) =>
    NextResponse.json(
      { url: request.url },
      { headers: { "Cache-Control": "public, max-age=15, s-maxage=30" } }
    );

  it.each([
    ["page=1&page=2", "page=2&page=1"],
    ["attr_colour=red&attr_colour=blue", "attr_colour=blue&attr_colour=red"],
    ["refs=l.1&refs=b.2", "refs=b.2&refs=l.1"],
    ["q=a%26b&q=a", "q=a&q=a%26b"],
  ])("keeps %s and %s apart: a repeated name's order decides the answer", async (one, two) => {
    const { cache } = memoryCache();
    for (const query of [one, two]) {
      const request = new Request(`https://verifymzansi.com/api/listings?${query}`);
      const response = await withPublicApiEdgeCache(request, () => answer(request), {
        cache,
        waitUntil: null,
      });
      expect(response.headers.get("X-Public-Edge-Cache")).toBe("MISS");
      expect(await response.json()).toEqual({ url: request.url });
    }
  });

  it("shares one entry however other names stand around a repeated one", async () => {
    const { cache, put } = memoryCache();
    for (const query of ["page=2&limit=4&page=1", "limit=4&page=2&page=1"]) {
      const request = new Request(`https://verifymzansi.com/api/listings?${query}`);
      await withPublicApiEdgeCache(request, () => answer(request), { cache, waitUntil: null });
    }
    expect(put).toHaveBeenCalledTimes(1);
  });

  it("leaves parameters the route does not read out of the key", async () => {
    const { cache, put } = memoryCache();
    for (const query of ["refs=l.1", "refs=l.1&utm_source=x", "junk=1&refs=l.1"]) {
      const request = new Request(`https://verifymzansi.com/api/feed/slides?${query}`);
      await withPublicApiEdgeCache(request, () => answer(request), {
        cache,
        waitUntil: null,
        params: ["refs"],
      });
    }
    expect(put).toHaveBeenCalledTimes(1);
  });

  it("counts the shared max age from the data's read time, and ignores what is older", async () => {
    vi.useFakeTimers();
    try {
      const { cache, put } = memoryCache();
      const request = new Request("https://verifymzansi.com/api/listings");
      const get = (age: number) =>
        withPublicApiEdgeCache(
          request,
          async () => {
            noteDataReadAt(Date.now() - age);
            return answer(request);
          },
          { cache, waitUntil: null }
        );
      const old = await get(30_000);
      expect(old.headers.get("Cache-Control")).toBe("public, max-age=0, s-maxage=0");
      expect(put).not.toHaveBeenCalled();
      const aged = await get(20_000);
      expect(aged.headers.get("Cache-Control")).toBe("public, max-age=10, s-maxage=10");
      vi.advanceTimersByTime(9_999);
      const hit = await get(0);
      expect(hit.headers.get("X-Public-Edge-Cache")).toBe("HIT");
      expect(hit.headers.get("Cache-Control")).toBe("public, max-age=0, s-maxage=0");
      expect(hit.headers.has("x-public-fresh-until")).toBe(false);
      vi.advanceTimersByTime(1);
      expect((await get(0)).headers.get("X-Public-Edge-Cache")).toBe("MISS");
    } finally {
      vi.useRealTimers();
    }
  });

  it("counts from the read time for an answer too large to store too", async () => {
    const { cache, put } = memoryCache();
    const response = await withPublicApiEdgeCache(
      new Request("https://verifymzansi.com/api/listings"),
      async () => {
        noteDataReadAt(Date.now() - 25_000);
        return NextResponse.json(
          { ok: true },
          {
            headers: {
              "Cache-Control": "public, max-age=15, s-maxage=30, stale-while-revalidate=60",
              "Content-Length": String(50 * 1024 * 1024),
            },
          }
        );
      },
      { cache, waitUntil: null }
    );
    expect(put).not.toHaveBeenCalled();
    expect(response.headers.get("Cache-Control")).toMatch(
      /^public, max-age=[45], s-maxage=[45], stale-while-revalidate=[45]$/
    );
  });

  it("never caches non-public, error, or Set-Cookie responses", async () => {
    const { cache, put } = memoryCache();

    await withPublicApiEdgeCache(
      new Request("https://verifymzansi.com/api/listings"),
      async () =>
        NextResponse.json(
          { error: "fail" },
          { status: 503, headers: { "Cache-Control": "public, max-age=30" } }
        ),
      { cache, waitUntil: null }
    );
    await withPublicApiEdgeCache(
      new Request("https://verifymzansi.com/api/listings"),
      async () =>
        NextResponse.json({ ok: true }, { headers: { "Cache-Control": "private, no-store" } }),
      { cache, waitUntil: null }
    );
    const withCookie = NextResponse.json(
      { ok: true },
      { headers: { "Cache-Control": "public, max-age=30" } }
    );
    withCookie.cookies.set("session", "abc");
    await withPublicApiEdgeCache(
      new Request("https://verifymzansi.com/api/listings"),
      async () => withCookie,
      { cache, waitUntil: null }
    );

    expect(put).not.toHaveBeenCalled();
  });
});
