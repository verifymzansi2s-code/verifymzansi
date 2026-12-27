/**
 * Zero-dependency client-side photo resizer for Android, iPhone, and desktop uploads.
 *
 * Uses `createImageBitmap` (which automatically respects EXIF orientation across
 * modern iOS Safari, Android Chrome, and desktop browsers) + `OffscreenCanvas`
 * (with HTMLCanvasElement fallback for older WebKit), always closing the bitmap
 * and zeroing canvas dimensions immediately to avoid mobile memory spikes.
 *
 * Never upscales, never returns a larger file than the input, and falls back
 * transparently to the original file whenever decoding/encoding is unsupported
 * (e.g. non-browser test environments, corrupt files, or unsupported formats).
 *
 * Server-side validation and mandatory pixel re-encoding remain authoritative.
 */

const RESIZABLE_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const DEFAULT_MIN_BYTES_TO_RESIZE = 350_000;
const DEFAULT_MAX_RAW_BYTES = 30 * 1024 * 1024;

const MIME_TO_EXT: Record<string, string> = {
  "image/jpeg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
};

export interface ClientResizeOptions {
  /** Longest edge in pixels; images smaller than this are never upscaled. */
  maxEdge: number;
  /** Lossy quality (0..1) for JPEG/WebP encoding. */
  quality: number;
  /** Skip files already at or below this byte threshold to keep crisp small assets untouched. */
  minBytesToResize?: number;
  /** Hard safety ceiling on raw input bytes decoded in mobile RAM (default 30 MB). */
  maxRawBytes?: number;
}

export interface ClientResizeResult {
  file: File;
  /** True when canvas produced a new in-memory File (safe to skip secondary arrayBuffer copies). */
  resized: boolean;
}

function replaceExtension(filename: string, mime: string): string {
  const ext = MIME_TO_EXT[mime];
  if (!ext) return filename;
  const trimmed = filename.trim();
  if (!trimmed) return `photo${ext}`;
  if (/\.[^.]+$/.test(trimmed)) return trimmed.replace(/\.[^.]+$/, ext);
  return `${trimmed}${ext}`;
}

async function encodeCanvas(
  bitmap: ImageBitmap,
  width: number,
  height: number,
  targetMime: string,
  quality: number
): Promise<Blob | null> {
  if (
    typeof OffscreenCanvas === "function" &&
    typeof OffscreenCanvas.prototype.convertToBlob === "function"
  ) {
    const canvas = new OffscreenCanvas(width, height);
    try {
      const ctx = canvas.getContext("2d");
      if (!ctx) return null;
      ctx.drawImage(bitmap, 0, 0, width, height);
      return await canvas.convertToBlob({
        type: targetMime,
        ...(targetMime === "image/png" ? {} : { quality }),
      });
    } finally {
      canvas.width = 0;
      canvas.height = 0;
    }
  }

  if (typeof document === "undefined") return null;
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  try {
    const ctx = canvas.getContext("2d");
    if (!ctx) return null;
    ctx.drawImage(bitmap, 0, 0, width, height);
    return await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, targetMime, targetMime === "image/png" ? undefined : quality)
    );
  } finally {
    canvas.width = 0;
    canvas.height = 0;
  }
}

export async function resizeImageClient(
  file: File,
  options: ClientResizeOptions
): Promise<ClientResizeResult> {
  const mime = file.type.split(";")[0]?.trim().toLowerCase() ?? "";
  if (!RESIZABLE_IMAGE_TYPES.has(mime)) {
    return { file, resized: false };
  }

  const minBytes = options.minBytesToResize ?? DEFAULT_MIN_BYTES_TO_RESIZE;
  const maxRawBytes = options.maxRawBytes ?? DEFAULT_MAX_RAW_BYTES;
  if (file.size === 0 || file.size <= minBytes || file.size > maxRawBytes) {
    return { file, resized: false };
  }

  if (typeof createImageBitmap !== "function") {
    return { file, resized: false };
  }

  let bitmap: ImageBitmap | null = null;
  try {
    bitmap = await createImageBitmap(file);
    const longest = Math.max(bitmap.width, bitmap.height);
    if (!(bitmap.width > 0 && bitmap.height > 0)) {
      return { file, resized: false };
    }
    const scale = longest > options.maxEdge ? options.maxEdge / longest : 1;
    const targetWidth = Math.max(1, Math.round(bitmap.width * scale));
    const targetHeight = Math.max(1, Math.round(bitmap.height * scale));

    // Choose an output MIME that preserves transparency for PNGs where possible,
    // while handling Safari/WebKit's lack of WebP canvas encoding gracefully.
    let blob: Blob | null = null;
    if (mime === "image/jpeg") {
      blob = await encodeCanvas(bitmap, targetWidth, targetHeight, "image/jpeg", options.quality);
    } else if (mime === "image/webp") {
      blob = await encodeCanvas(bitmap, targetWidth, targetHeight, "image/webp", options.quality);
      if (!blob || blob.type !== "image/webp") {
        blob = await encodeCanvas(bitmap, targetWidth, targetHeight, "image/jpeg", options.quality);
      }
    } else {
      // image/png: try WebP first (supports alpha and compresses screenshots/photos
      // dramatically better); fall back to resized PNG when WebP encoding is unavailable.
      const webp = await encodeCanvas(
        bitmap,
        targetWidth,
        targetHeight,
        "image/webp",
        options.quality
      );
      if (webp && webp.type === "image/webp" && webp.size > 0 && webp.size < file.size) {
        blob = webp;
      } else {
        blob = await encodeCanvas(bitmap, targetWidth, targetHeight, "image/png", options.quality);
      }
    }

    if (
      !blob ||
      blob.size === 0 ||
      blob.size >= file.size ||
      !RESIZABLE_IMAGE_TYPES.has(blob.type)
    ) {
      return { file, resized: false };
    }

    const nextName = replaceExtension(file.name, blob.type);
    const resizedFile = new File([blob], nextName, {
      type: blob.type,
      lastModified: file.lastModified,
    });
    return { file: resizedFile, resized: true };
  } catch {
    return { file, resized: false };
  } finally {
    bitmap?.close();
  }
}
