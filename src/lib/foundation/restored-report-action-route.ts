import "server-only";
import type { NextRequest } from "next/server";
import { z } from "zod";
import { handleFoundationOwnerRoute } from "./owner-route";
import { nativeReportReviewSchema } from "../admin/native-report-review";
import { adminFlaggingActionSchema } from "../validations/admin";
import {
  settleStaffCommand,
  staffCommandRefusal,
  FoundationStaffCommandError,
} from "./staff-command";
import { createLogger } from "../utils/logger";
import { forgetPublicPost } from "./forget-public-post";
import type { FoundationAuthenticatedApi } from "./authenticated-api";
const log = createLogger("NativeReportAction");
const inputSchema = adminFlaggingActionSchema
  .safeExtend({ foundation: nativeReportReviewSchema })
  .strict();
const reviewedPost = z.object({ post: z.object({ id: z.uuid() }).nullish() });
/** The post a claimed report is about, read before hiding it (the hide answer
 * does not name it, and a closed report can no longer be read). Only used to
 * clear cached copies: any failure gives null and never stops the action. */
async function reportedPostId(
  api: FoundationAuthenticatedApi,
  claim: { p_report_id: string; p_claim_generation: string; p_claim_nonce: string }
) {
  try {
    const { data, error } = await api.rpc("staff_review_report", claim, { get: false });
    return error ? null : (reviewedPost.parse(data).post?.id ?? null);
  } catch {
    return null;
  }
}
export function handleRestoredReportAction(request: NextRequest) {
  return handleFoundationOwnerRoute({
    request,
    log,
    action: "admin:flagging:action",
    mutate: true,
    refusal: staffCommandRefusal,
    signInMessage: "Sign in to review reports",
    unavailableMessage: "The action could not be confirmed. Reload reports before continuing.",
    command: async (api, body) => {
      const input = inputSchema.parse(body),
        scope = input.foundation;
      const minimum = input.action === "dismiss" ? 5 : 10;
      if (!input.reason || input.reason.length < minimum)
        throw new FoundationStaffCommandError(
          422,
          `Give a review reason of at least ${minimum} characters.`
        );
      if (input.action === "hide" && !scope.expectedPostRevision)
        throw new FoundationStaffCommandError(
          422,
          "Reload the report and inspect the current content before hiding it."
        );
      const hiddenPost =
        input.action === "hide"
          ? await reportedPostId(api, {
              p_report_id: input.reportId,
              p_claim_generation: scope.claimGeneration,
              p_claim_nonce: scope.claimNonce,
            })
          : null;
      const result = await settleStaffCommand(
        api.rpc(
          "execute_frontend_report_action_v2",
          {
            p_report: input.reportId,
            p_expected_revision: scope.expectedRevision,
            p_claim_generation: scope.claimGeneration,
            p_claim_nonce: scope.claimNonce,
            p_action: input.action,
            p_reason: input.reason,
            p_emergency: input.emergency ?? false,
            ...(input.durationDays ? { p_duration_days: input.durationDays } : {}),
            ...(scope.expectedPostRevision
              ? { p_expected_post_revision: scope.expectedPostRevision }
              : {}),
          },
          { get: false }
        ),
        z.object({
          report_id: z.literal(input.reportId),
          action: z.literal(input.action),
          status: z.enum(["dismissed", "applied", "proposed", "emergency_applied"]),
          reused: z.boolean().optional(),
          decision_id: z.uuid().optional(),
        })
      );
      if (
        (input.action === "dismiss" && result.status !== "dismissed") ||
        (["warn", "hide"].includes(input.action) && result.status !== "applied")
      )
        throw new FoundationStaffCommandError(
          503,
          "The report outcome could not be confirmed. Reload reports."
        );
      if (
        ["suspend", "ban"].includes(input.action) &&
        (!result.decision_id ||
          result.status !== (input.emergency ? "emergency_applied" : "proposed"))
      )
        throw new FoundationStaffCommandError(
          503,
          "The restriction proposal could not be confirmed. Reload reports."
        );
      if (hiddenPost) await forgetPublicPost(hiddenPost);
      const messages = {
        dismissed: "Report dismissed.",
        applied: "Action applied.",
        proposed: "Sent for approval. Someone else must approve it before it takes effect.",
        emergency_applied:
          "Emergency suspension applied for 72 hours. Someone else must approve the full action before then.",
      };
      return {
        success: true,
        action: input.action,
        status: result.status,
        decisionId: result.decision_id ?? null,
        reviewDecisionId: result.status === "emergency_applied" ? result.decision_id : null,
        message: messages[result.status],
      };
    },
  });
}
