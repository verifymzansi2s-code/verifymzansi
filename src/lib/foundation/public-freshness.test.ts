/** @vitest-environment node */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { publicPostCoreSchema } from "./public-post-contract";
import { forgetPublicPost, forgetPublicPosts } from "./forget-public-post";
import { resetPublicDetailMemoryForTests, restoredPublicDetail } from "./marketplace-server";
import { forgetMissingDetailPageAnswers, isMissingDetailPage } from "./missing-detail-page";
import { foundationFeedSlides } from "./feed-read";
import { loadShowroomItems, resetShowroomCachesForTests } from "../showroom/feed";

// The real caches, one on top of the other, over a stand-in for Cloudflare's
// cache and database. Only the clock moves; "database" is what a read returns.
vi.mock("./runtime-connection", () => ({
  readFoundationRuntimeConnection: () => ({
    url: "http://127.0.0.1:55441",
    expectedProjectRef: "local-foundation",
    publishableKey: "sb_publishable_fixture",
  }),
}));

const ID = "aaaaaaaa-aaaa-4aaa-8aaa-000000000001";
let title: string | null = "Old";
let reads: string[] = [];
const stored = new Map<string, { response: Response; until: number }>();
const url = (key: RequestInfo | URL) => (key as Request).url;
const edge = {
  match: async (key: RequestInfo | URL) => {
    const entry = stored.get(url(key));
    return entry && Date.now() < entry.until ? entry.response.clone() : undefined;
  },
  put: async (key: RequestInfo | URL, response: Response) => {
    const seconds = Number(/max-age=(\d+)/.exec(response.headers.get("cache-control")!)![1]);
    stored.set(url(key), { response: response.clone(), until: Date.now() + seconds * 1000 });
  },
  delete: async (key: RequestInfo | URL) => stored.delete(url(key)),
};

const core = () => ({
  id: ID,
  kind: "listing",
  area: "market",
  category: "electronics",
  activity: null,
  title,
  price_mode: "amount",
  price_cents: "100",
  price_negotiable: false,
  province: "gp",
  city: "gp_johannesburg",
  locality: "Johannesburg",
  condition: "good",
  published_at: "2026-10-16T12:00:00Z",
});
const card = () => ({
  ...publicPostCoreSchema.strip().parse(core()),
  summary: "",
  preview: { image_key: null, video_key: null },
  presentation: { business_type: null, event_window: null, frontend: { data: {}, media: [] } },
});

function database(name: string) {
  if (name === "get_public_post")
    return title === null
      ? null
      : {
          ...core(),
          description: null,
          visible_until: "2027-01-01T00:00:00Z",
          event_window: null,
          media: [],
          seller: { public_name: "Tester T.", avatar_object_key: null, identity_verified: true },
        };
  if (name === "get_public_contact_channels") return title === null ? null : ["call"];
  if (name === "search_post_cards")
    return {
      items: title === null ? [] : [{ ...card(), score: null }],
      total: title === null ? 0 : 1,
      next_cursor: null,
      sort: "newest",
      facets: { categories: {} },
      presentation_contract: "restored-public-v1",
    };
  if (name === "showroom_feed")
    return {
      items: title === null ? [] : [{ ...card(), is_new: false }],
      presentation_contract: "restored-public-v1",
    };
  return null;
}

const page = () => isMissingDetailPage({ area: "listing", id: ID });
const shownTitle = async () => (await restoredPublicDetail(ID))?.title ?? null;
/** Another server copy in the same data centre: empty memory, same edge cache. */
function newServerCopy() {
  resetPublicDetailMemoryForTests();
  forgetMissingDetailPageAnswers();
  resetShowroomCachesForTests();
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-31T10:00:00Z"));
  title = "Old";
  reads = [];
  stored.clear();
  newServerCopy();
  vi.stubGlobal("caches", { default: edge });
  vi.stubGlobal(
    "fetch",
    vi.fn(async (input: RequestInfo | URL) => {
      const name = new URL(input instanceof Request ? input.url : input).pathname.split("/").pop()!;
      reads.push(name);
      return Response.json(database(name));
    })
  );
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("one age limit through every cache", () => {
  it("never shows a post's detail more than 30 s after its database read", async () => {
    expect(await shownTitle()).toBe("Old");
    title = "New";
    // Fresh server copies meet each layer just before it runs out.
    for (const step of [14_000, 15_000]) {
      vi.advanceTimersByTime(step);
      newServerCopy();
      expect(await shownTitle()).toBe("Old");
    }
    vi.advanceTimersByTime(1_000);
    expect(await shownTitle()).toBe("New");
  });

  it("counts from the oldest part when another read filled the database cache first", async () => {
    await page(); // Reads get_public_post now.
    title = "New";
    vi.advanceTimersByTime(29_000);
    expect(await shownTitle()).toBe("Old");
    vi.advanceTimersByTime(1_000);
    expect(await shownTitle()).toBe("New");
  });

  it("gives the video feed the same limit", async () => {
    const slide = async () =>
      JSON.stringify([...(await foundationFeedSlides([{ kind: "l", id: ID }])).values()]);
    expect(await slide()).toContain("Old");
    title = "New";
    vi.advanceTimersByTime(29_999);
    newServerCopy();
    expect(await slide()).toContain("Old");
    vi.advanceTimersByTime(1);
    expect(await slide()).toContain("New");
  });

  it("keeps the answer that a page exists for a minute, not a minute per layer", async () => {
    expect(await page()).toBe(false);
    title = null;
    vi.advanceTimersByTime(59_999);
    newServerCopy();
    expect(await page()).toBe(false);
    vi.advanceTimersByTime(1);
    expect(await page()).toBe(true);
  });

  it("keeps a showroom order for a minute, not a minute per layer", async () => {
    const first = async () => (await loadShowroomItems("market", () => 0))[0]?.title;
    expect(await first()).toBe("Old");
    title = "New";
    vi.advanceTimersByTime(44_000);
    newServerCopy();
    expect(await first()).toBe("Old");
    vi.advanceTimersByTime(16_000);
    expect(await first()).toBe("New");
  });

  it("still answers repeat visits without the database", async () => {
    await shownTitle();
    const before = reads.length;
    vi.advanceTimersByTime(20_000);
    await shownTitle();
    newServerCopy();
    await shownTitle();
    expect(reads.length).toBe(before);
  });
});

describe("a post that left the site", () => {
  it.each([
    ["one post", (id: string) => forgetPublicPost(id)],
    ["a bulk action", (id: string) => forgetPublicPosts([id])],
  ])("is gone from its page at once after %s", async (_name, forget) => {
    expect(await page()).toBe(false);
    expect(await shownTitle()).toBe("Old");
    title = null;
    expect(await shownTitle()).toBe("Old");
    await forget(ID.toUpperCase());
    expect(await shownTitle()).toBeNull();
    expect(await page()).toBe(true);
  });

  it("clears without reading the database, and never fails the action", async () => {
    await shownTitle();
    const before = reads.length;
    await forgetPublicPost(ID);
    expect(reads.length).toBe(before);
    vi.stubGlobal("caches", {
      default: { ...edge, delete: async () => Promise.reject(new Error("cache down")) },
    });
    await expect(forgetPublicPost(ID)).resolves.toBeUndefined();
  });
});
