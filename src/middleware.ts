import { NextResponse, type NextRequest } from "next/server";
import { proxy } from "@/proxy";

// ── Security helpers ────────────────────────────────────────

/** Generate a per-request CSP nonce. */
function generateNonce(): string {
  return Buffer.from(crypto.randomUUID()).toString("base64");
}

/** Build a nonce-based Content-Security-Policy string. */
function buildCsp(nonce: string): string {
  return [
    "default-src 'self'",
    "base-uri 'self'",
    "frame-ancestors 'none'",
    "object-src 'none'",
    `script-src 'self' 'nonce-${nonce}' https://challenges.cloudflare.com`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https://tnygdgormnofpgjknlhr.supabase.co https://media.verifymzansi.co.za https://*.r2.cloudflarestorage.com https://storage.googleapis.com",
    "media-src 'self' blob: https://media.verifymzansi.co.za https://*.r2.cloudflarestorage.com https://storage.googleapis.com",
    "font-src 'self'",
    "connect-src 'self' https://tnygdgormnofpgjknlhr.supabase.co https://*.sentry.io https://challenges.cloudflare.com",
    "frame-src https://challenges.cloudflare.com",
    "form-action 'self'",
    "worker-src 'self'",
    "upgrade-insecure-requests",
  ].join("; ");
}

/** Attach all standard security headers to a response. */
function applySecurityHeaders(response: NextResponse, csp: string): void {
  response.headers.set("Content-Security-Policy", csp);
  response.headers.set("X-Content-Type-Options", "nosniff");
  response.headers.set("X-Frame-Options", "DENY");
  response.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
  response.headers.set(
    "Permissions-Policy",
    "camera=(), microphone=(), geolocation=(self), payment=(), usb=(), magnetometer=(), gyroscope=()"
  );

  if (process.env.NODE_ENV === "production") {
    response.headers.set(
      "Strict-Transport-Security",
      "max-age=31536000; includeSubDomains; preload"
    );
  }
}

/**
 * Wrap a proxy result with CSP nonce + security headers.
 * Redirects and error responses are returned unchanged.
 */
function withSecurityHeaders(request: NextRequest, proxyResponse: NextResponse): NextResponse {
  // Redirects skip CSP / nonce headers but still get basic security headers.
  // Error responses also get basic security headers.
  if (proxyResponse.headers.has("location") || proxyResponse.status >= 400) {
    proxyResponse.headers.set("X-Content-Type-Options", "nosniff");
    proxyResponse.headers.set("X-Frame-Options", "DENY");
    proxyResponse.headers.set("Referrer-Policy", "strict-origin-when-cross-origin");
    return proxyResponse;
  }

  const nonce = generateNonce();
  const csp = buildCsp(nonce);

  // Inject x-nonce so Server Components can read it via `headers()`
  const requestHeaders = new Headers(request.headers);
  requestHeaders.set("x-nonce", nonce);

  const response = NextResponse.next({
    request: { headers: requestHeaders },
  });

  // Preserve cookies set during auth (Supabase session refresh, etc.)
  for (const cookie of proxyResponse.cookies.getAll()) {
    response.cookies.set(cookie);
  }

  applySecurityHeaders(response, csp);

  return response;
}

// ── Middleware (auth + routing guards) ───────────────────────

export async function middleware(request: NextRequest) {
  const proxyResponse = await proxy(request);
  return withSecurityHeaders(request, proxyResponse);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|api/health|api/webhooks).*)"],
};
