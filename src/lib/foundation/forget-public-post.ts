import "server-only";
import { syncWorkerWaitUntil } from "../cache/worker-edge-cache";
import { forgetRememberedPublicDetail } from "./marketplace-server";
import { forgetDetailPagePost } from "./missing-detail-page";
import { createFoundationPublicApi } from "./public-api";
import { searchFoundationPresentedCards } from "./public-cards";
import { readFoundationPublicContactChannels, readFoundationPublicPost } from "./public-post";
import { createPublicRpcEvictionFetch } from "./public-rpc-cache";
import { readFoundationRuntimeConnection } from "./runtime-connection";
import { readFoundationStorefront } from "./storefront";

/** Clears the database read cache of one post's own reads. */
async function forgetPublicPostReads(id: string) {
  const api = createFoundationPublicApi(
    readFoundationRuntimeConnection(),
    createPublicRpcEvictionFetch()
  );
  // Each read ends in the eviction fetch's 503: only its cache entry matters.
  await Promise.allSettled([
    readFoundationPublicPost(api, { id }),
    readFoundationPublicContactChannels(api, { id }),
    searchFoundationPresentedCards(api, { post_id: id, offset: 0, limit: 1 }),
    searchFoundationPresentedCards(api, { post_id: id, limit: 1 }),
    readFoundationStorefront(api, id),
  ]);
}

/**
 * Clears every cached copy behind one post's public page after the post was
 * deleted, paused, sold, hidden by staff or changed, so its page is right at
 * once from this server copy, and from this data centre's shared cache.
 * Another running copy's own memory, other data centres, lists, and a read
 * already under way keep to the shared age limit (public-data-age.ts).
 * Never throws: the action itself has already succeeded.
 */
export async function forgetPublicPost(id: string): Promise<void> {
  const post = id.toLowerCase();
  // Deepest layer first, so a visit meanwhile cannot refill a cleared layer from
  // an old copy below it.
  await forgetPublicPostReads(post).catch(() => {
    // The action succeeded; a layer that could not be cleared keeps its age limit.
  });
  await forgetDetailPagePost(post).catch(() => {
    // As above.
  });
  forgetRememberedPublicDetail(post);
}

/** The same for a bulk action, after the reply where the platform allows it. */
export async function forgetPublicPosts(ids: readonly string[]): Promise<void> {
  const cleared = Promise.all(ids.map(forgetPublicPost));
  const waitUntil = syncWorkerWaitUntil();
  if (waitUntil) waitUntil(cleared);
  else await cleared;
}
