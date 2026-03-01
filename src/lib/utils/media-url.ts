/**
 * Normalize media URLs stored in the database.
 *
 * Uploaded photos may be stored with:
 *   1. An R2 S3-compatible URL (requires auth, not publicly accessible)
 *   2. A custom-domain URL like https://media.verifymzansi.co.za/…
 *
 * Both are rewritten to use the local media-proxy API route
 * (/api/media/serve/…) which reads from R2 with proper credentials
 * and returns the file with aggressive cache headers.
 */

const MEDIA_BASE = process.env.NEXT_PUBLIC_MEDIA_URL || "https://media.verifymzansi.co.za";

const PROXY_PREFIX = "/api/media/serve/";

/**
 * Rewrite an R2 or CDN media URL to the local proxy route.
 * Returns the original string unchanged if it's already proxied,
 * empty, or from a different origin.
 */
export function normalizeMediaUrl(url: string | null | undefined): string {
  if (!url) return "";

  // Already using the proxy route
  if (url.startsWith(PROXY_PREFIX)) return url;

  // Rewrite custom-domain media URLs → proxy
  if (url.startsWith(MEDIA_BASE + "/")) {
    const key = url.slice(MEDIA_BASE.length + 1);
    return `${PROXY_PREFIX}${key}`;
  }

  // Rewrite R2 S3-compatible URLs → proxy
  //   https://<bucket>.<account>.r2.cloudflarestorage.com/<key>
  const r2Match = url.match(/^https?:\/\/[^/]+\.r2\.cloudflarestorage\.com\/(.+)$/);
  if (r2Match) {
    return `${PROXY_PREFIX}${r2Match[1]}`;
  }

  // Return as-is for other URLs (external images, data URIs, etc.)
  return url;
}

/**
 * Normalize an array of media URLs.
 */
export function normalizeMediaUrls(urls: string[]): string[] {
  return urls.map(normalizeMediaUrl);
}
