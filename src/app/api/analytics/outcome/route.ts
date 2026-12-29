import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { BROWSER_OUTCOMES, MAX_OUTCOMES_PER_MESSAGE } from "@/lib/analytics/outcomes";
import { engagementClientKey, isCountableRequest } from "@/lib/engagement-route";
import { countOutcomes } from "@/lib/monitoring/outcome-counts";
import { parseJsonRequest } from "@/lib/utils/api";
import { createLogger } from "@/lib/utils/logger";
import { enforceSameOriginMutation } from "@/lib/utils/mutation-origin";
import { checkLocalRateLimit } from "@/lib/utils/rate-limit";

const log = createLogger("OutcomeRoute");
const MAX_BODY_BYTES = 1024;
/** Messages an address may send a minute; a page sends at most two. */
const PER_ADDRESS_LIMIT = 30;
const PER_ADDRESS_WINDOW_MS = 60_000;

const message = z.strictObject({
  counts: z.partialRecord(
    z.enum(BROWSER_OUTCOMES),
    z.number().int().min(1).max(MAX_OUTCOMES_PER_MESSAGE)
  ),
});

/**
 * POST /api/analytics/outcome
 *
 * The browser's counts of videos that started, started late or failed, and of
 * uploads that got no answer (src/lib/analytics/outcome-beacon.ts). Adds
 * numbers under fixed names and nothing else: no account, address, post, page
 * or browser is read into the count. No sign-in; origin checked, a small body,
 * and at most 30 messages a minute per address in each server copy. A browser
 * can lie, so these are for noticing trouble, never for deciding anything.
 */
export async function POST(request: NextRequest) {
  const blocked = enforceSameOriginMutation(request, log);
  if (blocked) return blocked;
  const done = () => new NextResponse(null, { status: 204 });
  if (!isCountableRequest(request)) return done();
  const limit = checkLocalRateLimit(
    engagementClientKey(request),
    "analytics:outcome",
    PER_ADDRESS_LIMIT,
    PER_ADDRESS_WINDOW_MS
  );
  if (limit.limited) return done();
  const parsed = message.safeParse(await parseJsonRequest(request, { maxBytes: MAX_BODY_BYTES }));
  if (!parsed.success) return NextResponse.json({ error: "Invalid counts" }, { status: 400 });
  await countOutcomes(parsed.data.counts);
  return done();
}
