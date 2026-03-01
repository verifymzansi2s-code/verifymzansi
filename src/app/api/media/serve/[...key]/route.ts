import { type NextRequest, NextResponse } from "next/server";
import { S3Client, GetObjectCommand } from "@aws-sdk/client-s3";

/**
 * Media proxy – reads objects from the public R2 bucket and returns them
 * with long-lived cache headers.  This guarantees images are always
 * accessible even when R2 public access / custom-domain is not configured.
 *
 * URL pattern:  /api/media/serve/<key…>
 * Example:      /api/media/serve/media/listing/abc123/17200000-xyz.jpg
 */

// ── Lazy-init R2 client (reuse singleton like storage.ts) ───────────────
let _client: S3Client | null = null;
let _configKey: string | null = null;

function getClient(): S3Client {
  const accountId = process.env.R2_ACCOUNT_ID;
  const accessKeyId = process.env.R2_ACCESS_KEY_ID;
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY;

  if (!accountId || !accessKeyId || !secretAccessKey) {
    throw new Error("R2 credentials not configured");
  }

  const ck = `${accountId}:${accessKeyId}`;
  if (_client && _configKey === ck) return _client;

  _client = new S3Client({
    region: "auto",
    endpoint: `https://${accountId}.r2.cloudflarestorage.com`,
    credentials: { accessKeyId, secretAccessKey },
  });
  _configKey = ck;
  return _client;
}

// ── Extension → MIME fallback table ─────────────────────────────────────
const MIME_MAP: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  svg: "image/svg+xml",
  mp4: "video/mp4",
  webm: "video/webm",
  ogg: "video/ogg",
};

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ key: string[] }> }
) {
  const segments = (await params).key;

  if (!segments || segments.length === 0) {
    return NextResponse.json({ error: "Missing key" }, { status: 400 });
  }

  const key = segments.join("/");

  // Security: reject path traversal and null bytes
  if (key.includes("..") || key.includes("\0") || key.includes("\\")) {
    return NextResponse.json({ error: "Invalid key" }, { status: 400 });
  }

  // ── Conditional GET (If-None-Match) ─────────────────────────────────
  const ifNoneMatch = request.headers.get("if-none-match");

  try {
    const bucket = process.env.R2_PUBLIC_BUCKET || "verifymzansi-public";
    const client = getClient();

    const command = new GetObjectCommand({ Bucket: bucket, Key: key });
    const response = await client.send(command);

    if (!response.Body) {
      return new NextResponse(null, { status: 404 });
    }

    // Support 304 Not Modified
    if (ifNoneMatch && response.ETag && ifNoneMatch === response.ETag) {
      return new NextResponse(null, { status: 304 });
    }

    const bodyBytes = await response.Body.transformToByteArray();
    const buffer = Buffer.from(bodyBytes);

    // Determine content type from R2 metadata or file extension
    const ext = key.split(".").pop()?.toLowerCase() ?? "";
    const contentType = response.ContentType || MIME_MAP[ext] || "application/octet-stream";

    return new NextResponse(buffer, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=31536000, immutable",
        ...(response.ETag ? { ETag: response.ETag } : {}),
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (err: unknown) {
    // NoSuchKey → 404
    if (err instanceof Error && err.name === "NoSuchKey") {
      return new NextResponse(null, { status: 404 });
    }
    console.error("Media serve error:", err);
    return NextResponse.json({ error: "Failed to serve media" }, { status: 500 });
  }
}
