import { NextResponse, type NextRequest } from "next/server";
import { createFoundationRouteContext } from "@/lib/foundation/request-route";
import { readFoundationRuntimeConnection } from "@/lib/foundation/runtime-connection";
import { createFoundationServiceApi } from "@/lib/foundation/service-api";
import { FoundationSessionError } from "@/lib/foundation/request-api";
import {
  uploadFoundationMedia,
  FoundationMediaError,
  IMAGES_ALLOWANCE_EXHAUSTED_MESSAGE,
  type FoundationUploadedMedia,
  type UploadFile,
} from "@/lib/foundation/media-upload";
import { openImagesAllowance } from "@/lib/media/images-allowance";
import { PARTIAL_FAILURE_HEADER } from "@/lib/monitoring/outcome-counts";
import { isReencodableImageType } from "@/lib/utils/image-reencode";
import { MAX_VIDEO_UPLOAD_BYTES } from "@/lib/media/upload-policy";
import {
  MULTIPART_BUDGET_THRESHOLD_BYTES,
  parseDeclaredUploadBytes,
  reserveIsolateUploadBytes,
  resetIsolateVideoUploadBudgetForTests,
} from "@/lib/media/isolate-upload-budget";
import { readVideoReport, type VideoReport } from "@/lib/media/video-rule";
import { enforceMutationRequest } from "@/lib/utils/mutation-guard";
import { createLogger } from "@/lib/utils/logger";
import { checkRateLimit, getClientRateLimitIdentity } from "@/lib/utils/rate-limit";
import {
  readBoundedRequestBytes,
  readBoundedRequestFormData,
  RequestBodyTooLargeError,
} from "@/lib/utils/request-body";
const log = createLogger("FoundationMediaUpload");
const MAX_CONCURRENT_FILE_UPLOADS = 3;

export { resetIsolateVideoUploadBudgetForTests };

export async function uploadFoundationMediaRequest(request: NextRequest) {
  const blocked = enforceMutationRequest(request, log);
  if (blocked) return blocked;
  let context: ReturnType<typeof createFoundationRouteContext>;
  try {
    context = createFoundationRouteContext(readFoundationRuntimeConnection(), request);
  } catch {
    return NextResponse.json(
      { error: "Media upload is temporarily unavailable" },
      {
        status: 503,
        headers: { "Cache-Control": "private, no-store", "CDN-Cache-Control": "no-store" },
      }
    );
  }
  try {
    const refused = async (key: string, action: string) => {
      const limit = await checkRateLimit({ key, action, degradedMode: "block" });
      return limit.limited
        ? NextResponse.json(
            {
              error: limit.degraded
                ? "Uploads are not available right now. Please try again in a few minutes."
                : "Too many uploads in a short time. Please wait a minute, then try again.",
            },
            { status: limit.degraded ? 503 : 429 }
          )
        : null;
    };
    const address = await refused(getClientRateLimitIdentity(request).key, "media:upload:address");
    if (address) return context.respond(address);
    const caller = await context.authenticateCaller();
    const own = await refused(caller.accountId, "media:upload");
    if (own) return context.respond(own);
    let files: UploadFile[];
    let videoReport: VideoReport | undefined;
    let releaseUploadBudget: (() => void) | undefined;
    const rawContentType = request.headers.get("content-type");
    const bodyType = rawContentType?.split(";")[0]?.trim().toLowerCase() ?? "";
    const rawContentLength = request.headers.get("content-length");
    const declaredHeaderBytes = rawContentLength ? Number(rawContentLength.trim()) : NaN;
    const isRawVideo = bodyType === "video/mp4" || bodyType === "video/quicktime";
    const maxAllowedBytes = isRawVideo ? MAX_VIDEO_UPLOAD_BYTES : MAX_VIDEO_UPLOAD_BYTES + 1048576;
    const exceedsSingleUploadLimit =
      Number.isFinite(declaredHeaderBytes) && declaredHeaderBytes > maxAllowedBytes;
    const shouldReserveBudget =
      !exceedsSingleUploadLimit &&
      (isRawVideo ||
        !Number.isFinite(declaredHeaderBytes) ||
        declaredHeaderBytes > MULTIPART_BUDGET_THRESHOLD_BYTES);
    if (shouldReserveBudget) {
      const declared = parseDeclaredUploadBytes(rawContentLength, maxAllowedBytes);
      const release = reserveIsolateUploadBytes(declared);
      if (!release) {
        void request.body?.cancel().catch(() => {
          // Not awaited; the request is refused below either way.
        });
        return context.respond(
          NextResponse.json(
            { error: "Upload server is busy. Please try again in a moment." },
            {
              status: 503,
              headers: { "Retry-After": "2" },
            }
          )
        );
      }
      releaseUploadBudget = release;
    }
    try {
      if (bodyType === "video/mp4" || bodyType === "video/quicktime") {
        // A video (an MP4, or a MOV the phone could not convert) is sent as the
        // whole body (server-media-upload.ts), so its bytes are read once into
        // one buffer; with its report in headers.
        const bytes = await readBoundedRequestBytes(request, MAX_VIDEO_UPLOAD_BYTES);
        files = [{ type: bodyType, size: bytes.length, bytes }];
        videoReport = readVideoReport(request.headers);
      } else {
        const form = await readBoundedRequestFormData(request, MAX_VIDEO_UPLOAD_BYTES + 1048576);
        files = form
          .getAll("files")
          .filter((value): value is File => value instanceof File && value.size > 0);
      }
      if (!files.length || files.length > 10)
        return context.respond(
          NextResponse.json({ error: "Choose one to ten media files" }, { status: 400 })
        );
      const objects: FoundationUploadedMedia[] = [];
      const errors: string[] = [];
      let status = 400;
      let serverFailed = false;
      let stored: Array<string | null> = [];
      const sharedAllowance = files.some((file) => isReencodableImageType(file.type))
        ? await openImagesAllowance()
        : undefined;
      try {
        // Reserve daily photo quota in deterministic order before launching
        // bounded parallel uploads so a mid-batch quota hit stops cleanly.
        const allowedFiles: UploadFile[] = [];
        let quotaError: string | null = null;
        let quotaStatus: number | null = null;
        for (const file of files) {
          if (isReencodableImageType(file.type)) {
            const photo = await checkRateLimit({
              key: caller.accountId,
              action: "media:photo",
              degradedMode: "block",
            });
            if (photo.limited) {
              quotaStatus = photo.degraded ? 503 : 429;
              quotaError = photo.degraded
                ? "Uploads are not available right now. Please try again in a few minutes."
                : "You have reached today's limit for photo uploads. Please try again tomorrow.";
              break;
            }
          }
          allowedFiles.push(file);
        }

        const outcomes: Array<
          | { ok: true; object: FoundationUploadedMedia }
          | { ok: false; status: number; message: string }
        > = new Array(allowedFiles.length);
        if (allowedFiles.length > 0) {
          const serviceApi = createFoundationServiceApi();
          let nextIndex = 0;
          const workerCount = Math.min(MAX_CONCURRENT_FILE_UPLOADS, allowedFiles.length);

          await Promise.all(
            Array.from({ length: workerCount }, async () => {
              while (nextIndex < allowedFiles.length) {
                const index = nextIndex++;
                const file = allowedFiles[index]!;
                try {
                  const uploaded = await uploadFoundationMedia(
                    caller.api,
                    serviceApi,
                    file,
                    undefined,
                    process.env,
                    videoReport,
                    sharedAllowance
                  );
                  outcomes[index] = { ok: true, object: uploaded };
                } catch (error) {
                  outcomes[index] = {
                    ok: false,
                    status: error instanceof FoundationMediaError ? error.status : 503,
                    message:
                      error instanceof FoundationMediaError &&
                      error.reason === "images_allowance_exhausted"
                        ? IMAGES_ALLOWANCE_EXHAUSTED_MESSAGE
                        : error instanceof FoundationMediaError && error.detail
                          ? error.detail
                          : "A file could not be uploaded. Check the format and storage allowance.",
                  };
                }
              }
            })
          );
        }

        for (const outcome of outcomes) {
          if (!outcome) continue;
          if (outcome.ok) {
            objects.push(outcome.object);
          } else {
            status = outcome.status;
            serverFailed ||= outcome.status >= 500;
            errors.push(outcome.message);
          }
        }
        stored = files.map((_, index) => {
          const outcome = outcomes[index];
          return outcome?.ok ? outcome.object.url : null;
        });
        if (quotaError) {
          status = quotaStatus ?? 429;
          serverFailed ||= status >= 500;
          errors.push(quotaError);
        }
      } finally {
        await sharedAllowance?.save();
      }
      return context.respond(
        NextResponse.json(
          {
            success: !errors.length,
            urls: objects.map((item) => item.url),
            objects,
            // Which files arrived, in the order they were sent: the phone sends only the others again.
            ...(errors.length ? { errors, stored } : {}),
          },
          {
            status: errors.length ? (objects.length ? 207 : status) : 200,
            headers: serverFailed ? { [PARTIAL_FAILURE_HEADER]: "server" } : {},
          }
        )
      );
    } finally {
      releaseUploadBudget?.();
    }
  } catch (error) {
    const status =
      error instanceof FoundationSessionError
        ? error.status
        : error instanceof RequestBodyTooLargeError
          ? 413
          : 503;
    return context.respond(
      NextResponse.json(
        {
          error: status === 401 ? "Sign in to upload media" : "Media upload could not be completed",
        },
        { status }
      )
    );
  }
}
