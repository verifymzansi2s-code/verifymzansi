/**
 * What the site counts to notice trouble it would otherwise not hear about:
 * uploads and enquiries that fail, and videos that do not start. A count is a
 * name from this list and a number; nothing says who, which post or which page.
 * Shared by the browser (./outcome-beacon.ts) and the server
 * (../monitoring/outcome-counts.ts).
 */

/** Counted by the server from its own answers. */
const SERVER_OUTCOMES = [
  "upload_ok",
  "upload_refused",
  "upload_failed",
  "enquiry_ok",
  "enquiry_refused",
  "enquiry_failed",
] as const;

/** Counted by the browser: the server never sees these happen. */
export const BROWSER_OUTCOMES = [
  /** The upload never got through: no answer at all (no signal, or it took too
   * long), or a busy server at every try. */
  "upload_no_answer",
  /** The first picture moved within 3 seconds of asking. */
  "video_started",
  /** It moved, but later than that. */
  "video_slow",
  /** Still nothing after 15 seconds. */
  "video_not_started",
  /** The phone could not load or play the file. */
  "video_failed",
  /** It stopped to load again after it had started (once a video). */
  "video_stalled",
] as const;

export type BrowserOutcome = (typeof BROWSER_OUTCOMES)[number];
export type Outcome = (typeof SERVER_OUTCOMES)[number] | BrowserOutcome;
export const OUTCOMES: readonly Outcome[] = [...SERVER_OUTCOMES, ...BROWSER_OUTCOMES];

/** The most one browser message may add to one name. */
export const MAX_OUTCOMES_PER_MESSAGE = 50;
