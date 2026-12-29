import type * as FetchRetry from "@/lib/utils/fetch-retry";
import { beforeEach, expect, it, vi } from "vitest";
import { uploadMediaViaServer } from "./server-media-upload";
import { MAX_VIDEO_UPLOAD_BYTES, mediaUploadTimeoutMs } from "@/lib/media/upload-policy";
const fetchRetry = vi.hoisted(() => vi.fn());
vi.mock("@/lib/utils/fetch-retry", () => ({ fetchWithRetry: fetchRetry }));
const countOutcome = vi.hoisted(() => vi.fn());
vi.mock("@/lib/analytics/outcome-beacon", () => ({ countOutcome }));
vi.mock("@/lib/utils/csrf", () => ({
  withCsrfHeaders: (headers?: HeadersInit) => new Headers(headers),
}));
const { fetchWithRetry: realFetchRetry } =
  await vi.importActual<typeof FetchRetry>("@/lib/utils/fetch-retry");
beforeEach(() => {
  fetchRetry.mockReset();
  fetchRetry.mockResolvedValue({
    ok: true,
    json: async () => ({ urls: ["https://media.example.com/video.mp4"] }),
  });
});
it.each(["listing", "business_cover", "promotion"] as const)(
  "allows a maximum-size video on a slow connection in %s",
  async (area) => {
    const file = new File(["video"], "clip.mp4", { type: "video/mp4" });
    Object.defineProperty(file, "size", { value: MAX_VIDEO_UPLOAD_BYTES });
    await uploadMediaViaServer({ files: [file], area, fallbackMessage: "failed" });
    const timeout = fetchRetry.mock.calls[0][3];
    expect(timeout).toBe(mediaUploadTimeoutMs(MAX_VIDEO_UPLOAD_BYTES));
    expect(timeout).toBeGreaterThan((MAX_VIDEO_UPLOAD_BYTES / 62_500) * 1000);
    expect(timeout).toBeLessThanOrEqual(15 * 60_000);
  }
);
it("allows slow image uploads enough time to transfer", async () => {
  await uploadMediaViaServer({
    files: [new File(["image"], "photo.jpg", { type: "image/jpeg" })],
    area: "listing",
    fallbackMessage: "failed",
  });
  expect(fetchRetry.mock.calls[0][3]).toBeGreaterThanOrEqual(120_000);
});

function photo(name: string, bytes: number) {
  const file = new File(["photo"], name, { type: "image/jpeg" });
  Object.defineProperty(file, "size", { value: bytes });
  return file;
}
/** Answers one URL for each photo of the request, unless `fail` says otherwise. */
function answerPhotos(fail: (names: string[]) => boolean = () => false) {
  fetchRetry.mockImplementation(async (_url: string, init: RequestInit) => {
    const names = (init.body as FormData).getAll("files").map((file) => (file as File).name);
    if (fail(names)) throw new TypeError("Failed to fetch");
    return { ok: true, json: async () => ({ urls: names.map((name) => `https://m/${name}`) }) };
  });
}
const sentNames = () =>
  fetchRetry.mock.calls.map((call) =>
    ((call[1] as RequestInit).body as FormData).getAll("files").map((file) => (file as File).name)
  );
const MB = 1024 * 1024;

it("gives each group of photos enough time for a slow connection", async () => {
  const files = Array.from({ length: 5 }, (_, i) => photo(`photo-${i}.jpg`, 5 * MB));
  answerPhotos();
  await uploadMediaViaServer({ files, area: "listing", fallbackMessage: "failed" });
  expect(fetchRetry).toHaveBeenCalledTimes(5);
  for (const call of fetchRetry.mock.calls)
    expect(call[3]).toBeGreaterThanOrEqual(((5 * MB) / 62_500) * 1000 + 30_000);
});

it("keeps an ordinary gallery in one request and its order across groups", async () => {
  answerPhotos();
  const small = [photo("a.jpg", MB), photo("b.jpg", MB), photo("c.jpg", MB)];
  await uploadMediaViaServer({ files: small, area: "listing", fallbackMessage: "failed" });
  expect(sentNames()).toEqual([["a.jpg", "b.jpg", "c.jpg"]]);

  fetchRetry.mockClear();
  const large = [photo("d.jpg", 2 * MB), photo("e.jpg", 2 * MB), photo("f.jpg", MB)];
  const urls = await uploadMediaViaServer({
    files: large,
    area: "listing",
    fallbackMessage: "failed",
  });
  expect(sentNames()).toEqual([["d.jpg"], ["e.jpg", "f.jpg"]]);
  expect(urls).toEqual(["https://m/d.jpg", "https://m/e.jpg", "https://m/f.jpg"]);
});

it("sends only the photos that did not arrive when the member tries again", async () => {
  const files = [photo("a.jpg", 3 * MB), photo("b.jpg", 3 * MB), photo("c.jpg", 3 * MB)];
  const seen: number[] = [];
  const send = (area: "listing" | "listing_logo" = "listing") =>
    uploadMediaViaServer({
      files,
      area,
      fallbackMessage: "failed",
      onProgress: (percent) => seen.push(percent),
    });
  answerPhotos((names) => names.includes("b.jpg"));
  await expect(send()).rejects.toThrow("Failed to fetch");
  expect(sentNames()).toEqual([["a.jpg"], ["b.jpg"]]);

  fetchRetry.mockClear();
  answerPhotos();
  expect(await send()).toEqual(["https://m/a.jpg", "https://m/b.jpg", "https://m/c.jpg"]);
  expect(sentNames()).toEqual([["b.jpg"], ["c.jpg"]]);
  expect(seen).toEqual([33]);

  // Nothing is sent twice, another place on the site is sent afresh, and the
  // memory ends well before the server clears unused files.
  fetchRetry.mockClear();
  await send();
  expect(fetchRetry).not.toHaveBeenCalled();
  await send("listing_logo");
  expect(fetchRetry).toHaveBeenCalledTimes(3);
  vi.useFakeTimers({ now: Date.now() + 31 * 60_000 });
  try {
    fetchRetry.mockClear();
    await send();
    expect(fetchRetry).toHaveBeenCalledTimes(3);
  } finally {
    vi.useRealTimers();
  }
});

it("sends only the refused photo of a group again", async () => {
  const files = [photo("a.jpg", MB / 2), photo("b.jpg", MB / 2), photo("c.jpg", MB / 2)];
  const send = () => uploadMediaViaServer({ files, area: "listing", fallbackMessage: "failed" });
  fetchRetry.mockReset();
  fetchRetry.mockResolvedValueOnce({
    ok: true,
    status: 207,
    headers: new Headers(),
    json: async () => ({
      urls: ["https://m/a.jpg", "https://m/c.jpg"],
      stored: ["https://m/a.jpg", null, "https://m/c.jpg"],
      errors: ["busy"],
    }),
  });
  await expect(send()).rejects.toThrow("failed");
  fetchRetry.mockClear();
  answerPhotos();
  expect(await send()).toEqual(["https://m/a.jpg", "https://m/b.jpg", "https://m/c.jpg"]);
  expect(sentNames()).toEqual([["b.jpg"]]);
});

it("shares one number of tries between lost connections and a busy server", async () => {
  vi.useFakeTimers();
  const network = vi.fn();
  vi.stubGlobal("fetch", network);
  try {
    network
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockRejectedValueOnce(new TypeError("Failed to fetch"))
      .mockResolvedValueOnce(new Response(null, { status: 503, headers: { "Retry-After": "1" } }))
      .mockRejectedValue(new TypeError("Failed to fetch"));
    fetchRetry.mockImplementation(realFetchRetry);
    const upload = uploadMediaViaServer({
      files: [new File(["video"], "clip.mp4", { type: "video/mp4" })],
      area: "listing",
      fallbackMessage: "failed",
    });
    const refused = expect(upload).rejects.toThrow("Failed to fetch");
    await vi.advanceTimersByTimeAsync(20_000);
    await refused;
    expect(network).toHaveBeenCalledTimes(4);
  } finally {
    fetchRetry.mockReset();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});

it.each([
  { urls: ["https://media.example.com/photo.jpg"], errors: ["second photo rejected"] },
  { urls: ["https://media.example.com/photo.jpg"] },
  { urls: [] },
])("rejects partial or empty upload responses: %j", async (payload) => {
  fetchRetry.mockResolvedValue({ ok: true, json: async () => payload });
  await expect(
    uploadMediaViaServer({
      files: [new File(["a"], "a.jpg"), new File(["b"], "b.jpg")],
      area: "listing",
      fallbackMessage: "Some images failed",
    })
  ).rejects.toThrow("Some images failed");
});

it("sends a single video as the whole body, with how it was made in headers", async () => {
  const video = new File(["video"], "clip.mp4", { type: "video/mp4" });
  await uploadMediaViaServer({
    files: [video],
    area: "listing",
    fallbackMessage: "failed",
    videoReport: { source: "converted", encoder: "webcodecs", originalBytes: 9_000_000 },
  });
  await uploadMediaViaServer({ files: [video], area: "listing", fallbackMessage: "failed" });
  const [first, second] = fetchRetry.mock.calls.map(([, init]) => init as RequestInit);
  expect(first!.body).toBe(video);
  const headers = first!.headers as Headers;
  expect(headers.get("content-type")).toBe("video/mp4");
  expect(headers.get("x-video-source")).toBe("converted");
  expect(headers.get("x-video-encoder")).toBe("webcodecs");
  expect(headers.get("x-video-original-bytes")).toBe("9000000");
  expect(second!.body).toBe(video);
  expect((second!.headers as Headers).get("x-video-source")).toBeNull();
});

it("sends photos as a form", async () => {
  fetchRetry.mockResolvedValue({
    ok: true,
    json: async () => ({ urls: ["https://media.example.com/a.jpg"] }),
  });
  await uploadMediaViaServer({
    files: [new File(["a"], "a.jpg", { type: "image/jpeg" })],
    area: "listing",
    fallbackMessage: "failed",
  });
  const body = (fetchRetry.mock.calls[0]![1] as RequestInit).body as FormData;
  expect(body.getAll("files")).toHaveLength(1);
});

it("shows the server's reason when it cannot store a video as it is", async () => {
  const reason =
    "This video can't be stored as it is. Refresh the page and choose it again, or export it as MP4 (H.264, up to 1080p).";
  fetchRetry.mockResolvedValue({
    ok: false,
    status: 400,
    headers: new Headers(),
    json: async () => ({ success: false, urls: [], objects: [], errors: [reason] }),
  });
  await expect(
    uploadMediaViaServer({
      files: [new File(["video"], "clip.mp4", { type: "video/mp4" })],
      area: "listing",
      fallbackMessage: "Video upload failed.",
      preferPayloadError: true,
    })
  ).rejects.toThrow(reason);
});

it("uses raw-body upload for parameterized mobile video MIME types and retries busy 503 responses", async () => {
  vi.useFakeTimers();
  try {
    const video = new File(["video"], "clip.mp4", {
      type: 'video/mp4; codecs="avc1.42E01E, mp4a.40.2"',
    });
    fetchRetry
      .mockResolvedValueOnce({
        ok: false,
        status: 503,
        headers: new Headers({ "retry-after": "1" }),
        json: async () => ({ error: "Upload server is busy." }),
      })
      .mockResolvedValueOnce({
        ok: true,
        status: 200,
        headers: new Headers(),
        json: async () => ({ urls: ["https://media.example.com/retried.mp4"] }),
      });

    const uploadPromise = uploadMediaViaServer({
      files: [video],
      area: "listing",
      fallbackMessage: "failed",
    });
    await vi.advanceTimersByTimeAsync(1_100);
    const urls = await uploadPromise;

    expect(urls).toEqual(["https://media.example.com/retried.mp4"]);
    expect(fetchRetry).toHaveBeenCalledTimes(2);
    const init = fetchRetry.mock.calls[0]![1] as RequestInit;
    expect(init.body).toBe(video);
    expect((init.headers as Headers).get("content-type")).toBe("video/mp4");
  } finally {
    vi.useRealTimers();
  }
});

it("counts an upload that met a busy server at every try, once", async () => {
  vi.useFakeTimers();
  try {
    countOutcome.mockClear();
    fetchRetry.mockReset();
    fetchRetry.mockResolvedValue({
      ok: false,
      status: 503,
      headers: new Headers({ "retry-after": "1" }),
      json: async () => ({ error: "Upload server is busy." }),
    });
    const upload = uploadMediaViaServer({
      files: [new File(["video"], "clip.mp4", { type: "video/mp4" })],
      area: "listing",
      fallbackMessage: "failed",
    });
    const refused = expect(upload).rejects.toThrow("failed");
    await vi.advanceTimersByTimeAsync(3_000);
    await refused;
    expect(fetchRetry).toHaveBeenCalledTimes(3);
    expect(countOutcome).toHaveBeenCalledExactlyOnceWith("upload_no_answer");
  } finally {
    fetchRetry.mockReset();
    vi.useRealTimers();
  }
});

it("prefers actionable 4xx server messages while keeping field fallbacks on 5xx and 207 in client-error mode", async () => {
  fetchRetry.mockResolvedValueOnce({
    ok: false,
    status: 413,
    headers: new Headers(),
    json: async () => ({ error: "File exceeds the 10 MB photo limit." }),
  });
  await expect(
    uploadMediaViaServer({
      files: [new File(["img"], "huge.jpg", { type: "image/jpeg" })],
      area: "business_logo",
      fallbackMessage: "Business logo upload failed. Retry the selected image.",
      preferPayloadError: "client-error",
    })
  ).rejects.toThrow("File exceeds the 10 MB photo limit.");

  fetchRetry.mockResolvedValueOnce({
    ok: false,
    status: 500,
    headers: new Headers(),
    json: async () => ({ error: "Failed to upload media" }),
  });
  await expect(
    uploadMediaViaServer({
      files: [new File(["img"], "logo.jpg", { type: "image/jpeg" })],
      area: "business_logo",
      fallbackMessage: "Business logo upload failed. Retry the selected image.",
      preferPayloadError: "client-error",
    })
  ).rejects.toThrow("Business logo upload failed. Retry the selected image.");

  fetchRetry.mockResolvedValueOnce({
    ok: true,
    status: 207,
    headers: new Headers(),
    json: async () => ({
      urls: ["https://media.example.com/1.jpg"],
      errors: ['"2.jpg": upload failed'],
    }),
  });
  await expect(
    uploadMediaViaServer({
      files: [
        new File(["1"], "1.jpg", { type: "image/jpeg" }),
        new File(["2"], "2.jpg", { type: "image/jpeg" }),
      ],
      area: "business_gallery",
      fallbackMessage: "One or more profile photos failed to upload. Retry the selected files.",
      preferPayloadError: "client-error",
    })
  ).rejects.toThrow("One or more profile photos failed to upload. Retry the selected files.");
});
