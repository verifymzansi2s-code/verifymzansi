import { countOutcome } from "@/lib/analytics/outcome-beacon";
import { withCsrfHeaders } from "@/lib/utils/csrf-client";
import { fetchWithRetry } from "@/lib/utils/fetch-retry";
import { xhrFetch, type UploadProgressHandler } from "@/lib/utils/xhr-upload";
import { mediaUploadTimeoutMs } from "@/lib/media/upload-policy";
import {
  appendTraceId,
  getPayloadError,
  getPayloadTraceId,
  parseStoredFiles,
  parseUploadJson,
  parseUploadResponse,
} from "@/app/post/_lib/media-upload-response";
import { normalizeCreatePostRuntimeError } from "@/app/post/_lib/create-post-errors";
import { videoReportHeaders, type VideoReport } from "@/lib/media/video-rule";
import type { UploadArea } from "@/types/enums";

/** Tries after the first, when the connection drops. */
const MAX_RETRIES = 2;
/** A dropped signal (a lift, a taxi between towers) may take this long to return. */
const OFFLINE_WAIT_MS = 60_000;

/**
 * Photos travel in groups of about this size. A lost signal then costs one
 * group again, not the whole gallery; phones shrink most photos to well under
 * 1 MB first, so an ordinary post is one or two requests.
 */
const PHOTO_GROUP_BYTES = 3 * 1024 * 1024;
/** As for a finished video: long before the server clears unused files (24 hours). */
const REMEMBER_PHOTO_MS = 30 * 60_000;
const uploadedPhotos = new WeakMap<File, Map<UploadArea, { url: string; expires: number }>>();

function rememberedPhoto(file: File, area: UploadArea): string | null {
  const saved = uploadedPhotos.get(file)?.get(area);
  return saved && saved.expires > Date.now() ? saved.url : null;
}

function rememberPhoto(file: File, area: UploadArea, url: string) {
  const saved = uploadedPhotos.get(file) ?? new Map();
  saved.set(area, { url, expires: Date.now() + REMEMBER_PHOTO_MS });
  uploadedPhotos.set(file, saved);
}

function photoGroups(files: File[]): File[][] {
  const groups: File[][] = [];
  let bytes = 0;
  for (const file of files) {
    const group = groups.at(-1);
    if (group && bytes + file.size <= PHOTO_GROUP_BYTES) {
      group.push(file);
      bytes += file.size;
    } else {
      groups.push([file]);
      bytes = file.size;
    }
  }
  return groups;
}

interface MediaUpload {
  files: File[];
  area: UploadArea;
  fallbackMessage: string;
  preferPayloadError?: boolean | "client-error";
  timeoutMs?: number;
  /** Percent of the request body sent (0-100); switches the request to XHR. */
  onProgress?: UploadProgressHandler;
  /** How a single prepared video was made, stored with its facts. */
  videoReport?: VideoReport;
}

/**
 * Uploads the files and answers their URLs in the same order. Photos that
 * already arrived are not sent again when the member presses the button again.
 */
export async function uploadMediaViaServer(upload: MediaUpload): Promise<string[]> {
  const { files, area, onProgress } = upload;
  if (!files.every((file) => file.type.startsWith("image/"))) return sendMedia(upload);

  const waiting = files.filter((file) => !rememberedPhoto(file, area));
  const totalBytes = files.reduce((total, file) => total + file.size, 0);
  let sentBytes = totalBytes - waiting.reduce((total, file) => total + file.size, 0);
  const report = (bytes: number) =>
    onProgress?.(totalBytes > 0 ? Math.min(100, Math.round((bytes / totalBytes) * 100)) : 100);
  const urls = new Map(files.map((file) => [file, rememberedPhoto(file, area)]));
  if (sentBytes > 0) report(sentBytes);

  for (const group of photoGroups(waiting)) {
    const groupBytes = group.reduce((total, file) => total + file.size, 0);
    const groupUrls = await sendMedia({
      ...upload,
      files: group,
      onProgress: onProgress && ((percent) => report(sentBytes + (groupBytes * percent) / 100)),
    });
    sentBytes += groupBytes;
    group.forEach((file, index) => {
      rememberPhoto(file, area, groupUrls[index]!);
      urls.set(file, groupUrls[index]!);
    });
  }
  return files.map((file) => urls.get(file)!);
}

/** One request: a video as the whole body, or a group of photos as a form. */
async function sendMedia({
  files,
  area,
  fallbackMessage,
  preferPayloadError = false,
  timeoutMs,
  onProgress,
  videoReport,
}: MediaUpload): Promise<string[]> {
  // An MP4, or a MOV the phone could not convert (the server converts it).
  // Strip MIME parameters (e.g. `video/mp4; codecs=...`) so mobile browsers
  // still take the single-buffer raw-body path instead of FormData.
  const firstType =
    files.length === 1 ? (files[0].type.split(";")[0]?.trim().toLowerCase() ?? "") : "";
  const video = firstType === "video/mp4" || firstType === "video/quicktime" ? files[0] : null;
  let body: BodyInit;
  let headers: Headers;
  if (video) {
    // A video goes as the whole body: the server reads it once into one
    // buffer (no multipart copy), with its report in headers.
    body = video;
    headers = withCsrfHeaders({ "Content-Type": firstType, ...videoReportHeaders(videoReport) });
  } else {
    const uploadData = new FormData();
    uploadData.append("area", area);
    files.forEach((file) => uploadData.append("files", file));
    body = uploadData;
    headers = withCsrfHeaders();
  }

  const effectiveTimeout =
    timeoutMs ?? mediaUploadTimeoutMs(files.reduce((total, file) => total + file.size, 0));
  const send = (input: RequestInfo | URL, init: RequestInit) =>
    onProgress ? xhrFetch(input, init, onProgress) : fetch(input, init);
  // Tries lost on the way are counted over the whole upload, also after a busy
  // answer: a large file never leaves the phone more than three times.
  let lost = 0;
  const fetcher = (input: RequestInfo | URL, init: RequestInit) =>
    send(input, init).catch((error: unknown) => {
      lost++;
      throw error;
    });

  let response: Response;
  for (let busyAttempt = 0; ; busyAttempt++) {
    response = await fetchWithRetry(
      "/api/media/upload",
      { method: "POST", headers, body },
      Math.max(0, MAX_RETRIES - lost),
      effectiveTimeout,
      fetcher,
      OFFLINE_WAIT_MS
    ).catch((error: unknown) => {
      // Every try failed on the way: only the phone knows about this one.
      countOutcome("upload_no_answer");
      throw error;
    });
    // When a Cloudflare Worker isolate is holding concurrent large video
    // uploads near its 128 MB memory ceiling it responds 503 with Retry-After
    // before reading the body, letting the retry land on a free isolate.
    const retryAfter = response.status === 503 ? response.headers?.get("retry-after") : null;
    if (!retryAfter) break;
    if (busyAttempt >= 2) {
      // The server leaves "busy" out of its counts, because it is tried again.
      countOutcome("upload_no_answer");
      break;
    }
    const waitSeconds = Math.min(5, Math.max(1, Number(retryAfter) || 2));
    await new Promise((resolve) => setTimeout(resolve, waitSeconds * 1000));
  }

  const payload = await parseUploadJson(response);
  const { urls, errors } = parseUploadResponse(payload);
  const uploadSucceeded = response.ok && errors.length === 0 && urls.length === files.length;

  if (!uploadSucceeded) {
    if (!video)
      parseStoredFiles(payload, files.length)?.forEach((url, index) => {
        if (url) rememberPhoto(files[index]!, area, url);
      });
    const traceId = getPayloadTraceId(payload, response);
    const payloadMessage = errors[0] ?? getPayloadError(payload);
    const shouldPreferPayloadError =
      preferPayloadError === true ||
      (preferPayloadError === "client-error" && response.status >= 400 && response.status < 500);
    const message =
      shouldPreferPayloadError && payloadMessage
        ? normalizeCreatePostRuntimeError(new Error(payloadMessage), fallbackMessage)
        : fallbackMessage;
    throw new Error(appendTraceId(message, traceId));
  }

  return urls;
}

export async function uploadMediaFileViaServer({
  file,
  area,
  fallbackMessage,
  preferPayloadError,
  timeoutMs,
  onProgress,
  videoReport,
}: {
  file: File;
  area: UploadArea;
  fallbackMessage: string;
  preferPayloadError?: boolean | "client-error";
  timeoutMs?: number;
  onProgress?: UploadProgressHandler;
  videoReport?: VideoReport;
}): Promise<string> {
  const urls = await uploadMediaViaServer({
    files: [file],
    area,
    fallbackMessage,
    preferPayloadError,
    timeoutMs,
    onProgress,
    videoReport,
  });

  return urls[0] ?? "";
}
