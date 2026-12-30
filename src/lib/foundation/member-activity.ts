import { z } from "zod";
import type { FoundationAuthenticatedApi } from "./authenticated-api";

const totals = z.strictObject({ received: z.int().nonnegative(), unread: z.int().nonnegative() });

export async function readEnquiryTotals(api: FoundationAuthenticatedApi) {
  const { data, error } = await api.rpc("get_my_enquiry_totals", {}, { get: false });
  if (error) throw new Error("Could not load enquiry counts");
  return totals.parse(data);
}
