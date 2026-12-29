import { MAX_OUTCOMES_PER_MESSAGE, type BrowserOutcome } from "./outcomes";

/**
 * Sends the browser's counts to /api/analytics/outcome: when the page is left
 * or hidden, and at most every 30 seconds while it stays open; without a
 * connection it waits until that returns, or the counts would be lost just when
 * an upload got no answer. Nothing is sent
 * for a browser that asks not to be tracked.
 */
const ENDPOINT = "/api/analytics/outcome";
const SEND_AFTER_MS = 30_000;

const waiting = new Map<BrowserOutcome, number>();
let timer: ReturnType<typeof setTimeout> | null = null;
let listening = false;

function flush() {
  if (timer) clearTimeout(timer);
  timer = null;
  if (waiting.size === 0 || navigator.onLine === false) return;
  const body = JSON.stringify({ counts: Object.fromEntries(waiting) });
  waiting.clear();
  try {
    const sent = navigator.sendBeacon?.(ENDPOINT, new Blob([body], { type: "application/json" }));
    if (sent) return;
  } catch {
    // Fall through to fetch.
  }
  void fetch(ENDPOINT, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body,
    keepalive: true,
  }).catch(() => {
    // Counting must never interrupt anything.
  });
}

export function countOutcome(name: BrowserOutcome) {
  if (typeof window === "undefined" || navigator.doNotTrack === "1") return;
  waiting.set(name, Math.min((waiting.get(name) ?? 0) + 1, MAX_OUTCOMES_PER_MESSAGE));
  if (!listening) {
    listening = true;
    window.addEventListener("pagehide", flush);
    window.addEventListener("online", flush);
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "hidden") flush();
    });
  }
  timer ??= setTimeout(flush, SEND_AFTER_MS);
}
