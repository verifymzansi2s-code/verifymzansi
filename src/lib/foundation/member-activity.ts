import { z } from "zod";
import type { FoundationAuthenticatedApi } from "./authenticated-api";

const likedPosts = z
  .array(
    z.strictObject({
      id: z.uuid(),
      area: z.enum(["market", "business", "tourism_events"]),
      title: z.string(),
    })
  )
  .max(100);
const totals = z.strictObject({ received: z.int().nonnegative(), unread: z.int().nonnegative() });

export async function readLikedPosts(api: FoundationAuthenticatedApi) {
  const { data, error } = await api.rpc("list_my_liked_posts", {}, { get: false });
  if (error) throw new Error("Could not load liked posts");
  return likedPosts.parse(data);
}

export async function readEnquiryTotals(api: FoundationAuthenticatedApi) {
  const { data, error } = await api.rpc("get_my_enquiry_totals", {}, { get: false });
  if (error) throw new Error("Could not load enquiry counts");
  return totals.parse(data);
}
