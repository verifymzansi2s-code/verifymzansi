// Server-side network fence for the foundation test copy's website (M0.9b).
// `serve` preloads it into the copy's `next start` process only (never into a
// build, the stub suite or production), through
// scripts/lib/foundation-e2e-outbound-preload.mjs. It wraps fetch:
// - requests to this machine (loopback) go through unchanged;
// - the password breach check (a k-anonymity range request) is answered here
//   with "not found", so registration works without the internet, except for
//   the copy's one known-breached test password (KNOWN_BREACHED_PASSWORD);
// - in the speed profile only (`localPhotos`), a read from the copy's made-up
//   storage account is answered from public/e2e-media: browser test mode, which
//   serves those files otherwise, is off there;
// - every other request is refused before it leaves the machine.
// Each answered or refused request is recorded (origin only, no path, query or
// body) in tmp/foundation-e2e/outbound.jsonl, so browser tests can prove that
// no provider (SMS, email, payments, identity checks) was contacted.
import { appendFileSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { OUTBOUND_LOG_FILE } from "./foundation-e2e-target.mjs";

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);
const BREACH_CHECK_HOST = "api.pwnedpasswords.com";
/** The breach service's public SHA-1 digest of KNOWN_BREACHED_PASSWORD
 * (foundation-e2e-target.mjs), written out so the fence hashes no password.
 * scripts/foundation-e2e-target.test.mjs proves it through the website's own
 * breach-check parser. */
const KNOWN_BREACHED_SHA1 = "E6B6AFBD6D76BB5D2041542D7D2E3FAC5BB05593";

/**
 * @param {string} href
 * @returns {"local" | "breach-check" | "blocked"}
 */
export function classifyOutbound(href) {
  let url;
  try {
    url = new URL(href);
  } catch {
    return "blocked";
  }
  if (url.username || url.password) return "blocked";
  if ((url.protocol === "http:" || url.protocol === "https:") && LOOPBACK_HOSTS.has(url.hostname))
    return "local";
  if (
    url.protocol === "https:" &&
    url.hostname === BREACH_CHECK_HOST &&
    url.port === "" &&
    /^\/range\/[0-9A-F]{5}$/i.test(url.pathname) &&
    !url.search
  )
    return "breach-check";
  return "blocked";
}

/** A padded range reply in which no suffix matches: one padding entry with
 * count 0, the format the breach service itself uses for padding. For the
 * range holding KNOWN_BREACHED_PASSWORD, its suffix is listed as seen often.
 * @param {string} [prefix] the five hex characters of the range request
 */
export function breachCheckReply(prefix = "") {
  const padding = `${"0".repeat(35)}:0\r\n`;
  return prefix.toUpperCase() === KNOWN_BREACHED_SHA1.slice(0, 5)
    ? `${KNOWN_BREACHED_SHA1.slice(5)}:1000\r\n${padding}`
    : padding;
}

/** The copy's made-up storage account (R2_ACCOUNT_ID and R2_PUBLIC_BUCKET in
 * foundation-e2e-website.mjs); no such account exists. */
const LOCAL_STORAGE_HOST = "verifymzansi-public.playwright-r2-account.r2.cloudflarestorage.com";

function photoType(bytes) {
  if (bytes.toString("latin1", 8, 12) === "WEBP") return "image/webp";
  if (bytes.toString("latin1", 4, 8) === "ftyp") return "video/mp4";
  if (bytes.toString("latin1", 1, 4) === "PNG") return "image/png";
  return "image/jpeg";
}

/**
 * Answers a storage read from the copy's own files, in the storage service's
 * own format. Null for anything else, which stays refused.
 * @param {string} href
 * @param {{ root: string, method: string, range?: string | null }} options
 */
export function localPhotoReply(href, { root, method, range }) {
  const url = URL.canParse(href) ? new URL(href) : null;
  if (url?.protocol !== "https:" || url.host !== LOCAL_STORAGE_HOST) return null;
  if (method !== "GET" && method !== "HEAD") return null;
  let bytes;
  try {
    // One plain file name below media/, so a key never leaves the folder.
    const name = /^\/media\/([A-Za-z0-9-]+(?:\.[A-Za-z0-9]+)*)$/.exec(url.pathname)?.[1];
    bytes = name && readFileSync(path.join(root, "public", "e2e-media", "media", name));
  } catch {
    // Missing: answered as the storage service does, below.
  }
  if (!bytes)
    return new Response(
      method === "HEAD" ? null : "<Error><Code>NoSuchKey</Code><Message>Missing</Message></Error>",
      { status: 404, headers: { "Content-Type": "application/xml" } }
    );
  const headers = { "Content-Type": photoType(bytes), "Accept-Ranges": "bytes" };
  const wanted = /^bytes=(\d+)-(\d*)$/.exec(range ?? "");
  const start = wanted ? Number(wanted[1]) : 0;
  const end = wanted?.[2] ? Math.min(Number(wanted[2]), bytes.length - 1) : bytes.length - 1;
  const part = wanted && start <= end ? bytes.subarray(start, end + 1) : bytes;
  const partial = part !== bytes;
  return new Response(method === "HEAD" ? null : part, {
    status: partial ? 206 : 200,
    headers: {
      ...headers,
      "Content-Length": String(part.length),
      ...(partial ? { "Content-Range": `bytes ${start}-${end}/${bytes.length}` } : {}),
    },
  });
}

function originOf(href) {
  try {
    return new URL(href).origin;
  } catch {
    return "unparseable";
  }
}

/**
 * Replaces globalThis.fetch with the fence. Returns the installed function.
 * @param {{ root?: string, fetchImpl?: typeof fetch, localPhotos?: boolean }} [options]
 */
export function installOutboundGuard({
  root = process.cwd(),
  fetchImpl = globalThis.fetch,
  localPhotos = false,
} = {}) {
  if (typeof fetchImpl !== "function") throw new Error("No fetch to guard");
  const file = path.resolve(root, OUTBOUND_LOG_FILE);
  const record = (origin, outcome) => {
    try {
      mkdirSync(path.dirname(file), { recursive: true });
      appendFileSync(
        file,
        `${JSON.stringify({ origin, outcome, at: new Date().toISOString() })}\n`
      );
    } catch {
      // Recording is evidence only; the fence itself never depends on it.
    }
  };
  /** @type {typeof fetch} */
  const guarded = async (input, init) => {
    const href =
      input instanceof Request ? input.url : input instanceof URL ? input.href : String(input);
    const kind = classifyOutbound(href);
    if (kind === "local") return fetchImpl(input, init);
    if (kind === "breach-check") {
      record(originOf(href), "answered-locally");
      return new Response(breachCheckReply(new URL(href).pathname.slice("/range/".length)), {
        status: 200,
        headers: { "Content-Type": "text/plain" },
      });
    }
    if (localPhotos) {
      const request = input instanceof Request ? input : null;
      const reply = localPhotoReply(href, {
        root,
        method: (init?.method ?? request?.method ?? "GET").toUpperCase(),
        range: new Headers(init?.headers ?? request?.headers).get("range"),
      });
      if (reply) return reply;
    }
    record(originOf(href), "blocked");
    throw new TypeError("fetch failed: the foundation test copy keeps requests on this machine");
  };
  globalThis.fetch = guarded;
  return guarded;
}
