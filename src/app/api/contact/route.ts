import type { NextRequest } from "next/server";
import { sendQueuedEmailsSoon } from "@/lib/foundation/send-queued-emails";
import { postFoundationContactEnquiry } from "@/lib/foundation/contact-enquiry-route";
import { countAnswer } from "@/lib/monitoring/outcome-counts";

export async function POST(request: NextRequest) {
  return sendQueuedEmailsSoon(
    await countAnswer("enquiry", await postFoundationContactEnquiry(request))
  );
}
