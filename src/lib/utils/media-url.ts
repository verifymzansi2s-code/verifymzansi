/**
 * Normalize media URLs stored in the database.
 *
 * When R2_PUBLIC_URL is not set during upload, the storage service falls back
 * to the S3-compatible URL format:
 *   https://<bucket>.<account-id>.r2.cloudflarestorage.com/<key>
 *
 * These URLs require authentication and are NOT publicly accessible.
 * This utility rewrites them to use the public CDN custom domain.
 */

const MEDIA_BASE = process.env.NEXT_PUBLIC_MEDIA_URL || "https://media.verifymzansi.co.za";

/**
 * Rewrite an R2 S3-compatible URL to the public CDN domain.
 * Returns the original string unchanged if it's already correct,
 * empty, or from a different origin.
 */
export function normalizeMediaUrl(url: string | null | undefined): string {
  if (!url) return "";

  // Already using the correct public domain
  if (url.startsWith(MEDIA_BASE)) return url;

  // Match R2 S3-compatible URLs:
  //   https://<bucket>.<account>.r2.cloudflarestorage.com/<key>
  const r2Match = url.match(/^https?:\/\/[^/]+\.r2\.cloudflarestorage\.com\/(.+)$/);
  if (r2Match) {
    return `${MEDIA_BASE}/${r2Match[1]}`;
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
