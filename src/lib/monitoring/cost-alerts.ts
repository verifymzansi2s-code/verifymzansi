import "server-only";
import { SUPPORT_CONTACT_EMAIL } from "@/lib/contact-email";
import {
  ACCOUNT_EMAILS_DAILY_LIMIT,
  counterStore,
  EMAILS_DAILY_ALERT_AT,
  IMAGES_INCLUDED_MONTHLY_TRANSFORMATIONS,
  IMAGES_MONTHLY_BUDGET,
  PHOTOS_BUDGET_ALERT_AT,
  PHOTOS_MONTHLY_ALERT_AT,
  R2_USD_PER_GB_MONTH,
  STORAGE_ALERTS_AT_GB,
} from "@/lib/monitoring/free-plan-limits";
import type { Failing } from "@/lib/monitoring/outcome-counts";
import type { sendStaffOperationsEmail } from "@/lib/services/email";
import { createLogger } from "@/lib/utils/logger";

/**
 * Cost alerts (owner decision Q6): one staff email, one "ALERT"
 * log line and one Sentry message when
 *
 * - Resend counts 80 emails sent today (free plan: 100 a day). The count is
 *   Resend's own `x-resend-daily-quota` header, which every send answer
 *   carries on the free plan, so no extra call or token is needed; it is seen
 *   on the site's next send. Account emails (sign-up, password) are not in it:
 *   Supabase sends them through Cloudflare, 200 a day, with an alert at 80%;
 * - 4,000 photo transformations are counted in a UTC month (5,000 are included
 *   in the plan, the rest are billed), and again at 80% of the site's own
 *   monthly budget, from the month's counter (../media/images-allowance.ts);
 * - Supabase Auth refuses an email because of its hourly total;
 * - posted videos wait too long for the video copies job, or failed (once a
 *   day; an operations alert that shares the same once-a-day memory).
 *
 * Checked only where the count changes, and only once it has reached the
 * threshold: below it nothing is read or written. Delivered once per day
 * (emails) or month (photos): an alert counts as sent only after the provider
 * accepted its email. Until then it is kept, word for word, in the KV namespace
 * OTP_RATE_LIMITS and tried again (RETRY_MINUTES; every 5 minutes the
 * operations job looks for due ones). The email's key is the day or month, so
 * copies racing within the same minute, and a try whose answer was lost, still
 * deliver one email. Never throws.
 *
 * Every message names its own day or month (UTC), and is tried only while that
 * lasts. After it the message is marked "expired unsent" and staff get one late
 * notice, under its own key, that says the day or month has ended; none when the
 * new day or month already raised the same warning.
 *
 * The caller passes the email service's sendStaffOperationsEmail, so this
 * module does not import the email service, which calls it.
 */

export type SendStaffEmail = typeof sendStaffOperationsEmail;

const EMAILS_DAILY_FREE_LIMIT = 100;

const log = createLogger("CostAlerts");

type CostAlert = {
  key: string;
  subject: string;
  title: string;
  intro: string;
  used: string;
  /** Where the steps are and why it was sent, when it is not about a cost. */
  closing?: string;
  reason?: string;
};

/**
 * An alert whose email is not confirmed yet. The email is kept word for word:
 * the provider answers a repeat of the same key and content with the first
 * email instead of sending a second one, but refuses the key with other content.
 */
type Pending = {
  alert: CostAlert;
  attempts: number;
  /** Refusals because the key was already used: the provider took an earlier email. */
  unknown: number;
  firstAt: number;
  nextAt: number;
};

const MINUTE = 60_000;
/** Waits between tries: 9 tries in about 22 hours, inside the 24 hours the
 * provider remembers a key, and past the daily reset of its allowance. */
const RETRY_MINUTES = [5, 15, 30, 60, 120, 240, 360, 480];
const DONE_TTL_SECONDS = 40 * 24 * 60 * 60;
/** An alert that ran out of tries may be raised afresh a day later. */
const PENDING_TTL_SECONDS = 2 * 24 * 60 * 60;
/** Kept apart from the "done" mark: KV takes one write a second per key. */
const PENDING_PREFIX = "cost-alert-pending/";

/** This server copy's memory: delivered alerts, and those still being tried. */
const doneHere = new Set<string>();
const pendingHere = new Map<string, Pending>();
const sending = new Set<string>();

const MONTHS =
  "January February March April May June July August September October November December".split(
    " "
  );
/** "December 2026", or "5 December 2026". */
const named = (period: string) => {
  const [year, month, date] = period.split("-");
  return `${date ? `${Number(date)} ` : ""}${MONTHS[Number(month) - 1]} ${year}`;
};
const dayOf = (at: Date) => at.toISOString().slice(0, 10);
const monthOf = (at: Date) => at.toISOString().slice(0, 7);
const thisDay = (at: Date) => named(dayOf(at));
const thisMonth = (at: Date) => named(monthOf(at));
/** "1 January 2027": when a monthly allowance opens again. */
const nextMonth = (at: Date) =>
  named(dayOf(new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth() + 1, 1))));

/** The day or month (UTC) an alert is about: its key ends with it. A late
 * notice has none, so it is tried like any other until it is sent. */
function periodOf(key: string) {
  const found = /^(.*\/)(\d{4}-\d{2}(-\d{2})?)$/.exec(key);
  if (!found) return null;
  const [, prefix, period, day] = found;
  return {
    period,
    isOver: (at: Date) => current(at) > period,
    keyNow: (at: Date) => prefix + current(at),
  };
  function current(at: Date) {
    return day ? dayOf(at) : monthOf(at);
  }
}

const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** The shared memory, or undefined when it cannot be reached. */
async function sharedStore() {
  try {
    return (await counterStore()) ?? undefined;
  } catch {
    return undefined;
  }
}
type Store = Awaited<ReturnType<typeof sharedStore>>;

/** "done", an unconfirmed alert, or null when it was never raised. */
async function remembered(store: Store, key: string): Promise<"done" | Pending | null> {
  if (doneHere.has(key)) return "done";
  let shared: Pending | null = null;
  try {
    const [done, pending] = store
      ? await Promise.all([store.get(key), store.get(PENDING_PREFIX + key)])
      : [null, null];
    if (done !== null) {
      doneHere.add(key);
      pendingHere.delete(key);
      return "done";
    }
    if (pending !== null) shared = JSON.parse(pending) as Pending;
  } catch (error) {
    // Without the shared memory the email's key still stops repeats that day.
    log.warn("Cost alert memory unavailable", { error: reasonOf(error) });
  }
  const here = pendingHere.get(key) ?? null;
  // The shared memory can be a minute old: whichever has tried more is right.
  if (!here) return shared;
  return shared && shared.attempts > here.attempts ? shared : here;
}

async function remember(store: Store, key: string, state: "done" | "expired" | Pending) {
  const over = state === "done" || state === "expired";
  if (over) {
    doneHere.add(key);
    pendingHere.delete(key);
  } else pendingHere.set(key, state);
  try {
    if (over)
      await store?.put(
        key,
        `${state === "expired" ? "expired unsent " : ""}${new Date().toISOString()}`,
        {
          expirationTtl: DONE_TTL_SECONDS,
        }
      );
    else
      await store?.put(PENDING_PREFIX + key, JSON.stringify(state), {
        expirationTtl: PENDING_TTL_SECONDS,
      });
  } catch (error) {
    log.warn("Cost alert memory unavailable", { error: reasonOf(error) });
  }
}

/** One try at the alert's email. True when it is confirmed (or as good as). */
async function deliver(store: Store, pending: Pending, now: number, send: SendStaffEmail) {
  const { alert } = pending;
  const wait = RETRY_MINUTES[pending.attempts];
  const next: Pending = {
    ...pending,
    attempts: pending.attempts + 1,
    nextAt: wait === undefined ? Number.MAX_SAFE_INTEGER : now + wait * MINUTE,
  };
  // Saved before sending: a copy that stops half-way is followed by a retry,
  // and other copies leave this try alone.
  await remember(store, alert.key, next);
  let error: string | undefined;
  try {
    const sent = await send({
      to: [SUPPORT_CONTACT_EMAIL],
      idempotencyKey: alert.key,
      subject: alert.subject,
      title: alert.title,
      intro: alert.intro,
      sections: [{ rows: [["Used", alert.used]] }],
      closing: alert.closing ?? "See docs/RUNBOOK.md, Free-plan cost alerts.",
      reason: alert.reason ?? "VerifyMzansi sends free-plan cost alerts to the support address.",
      tone: "warning",
    });
    if (sent.success) {
      await remember(store, alert.key, "done");
      return true;
    }
    if (sent.keyAlreadyUsed) next.unknown += 1;
    error = sent.error;
  } catch (thrown) {
    error = reasonOf(thrown);
  }
  // Refused twice as already used: another copy's email with this key was accepted.
  // A try that is only "in progress" proves nothing and is tried again.
  if (next.unknown >= 2) {
    await remember(store, alert.key, "done");
    return true;
  }
  if (next.unknown > pending.unknown) await remember(store, alert.key, next);
  log.error(
    wait === undefined ? "ALERT cost alert email given up" : "Cost alert email not sent yet",
    { alert: alert.key, attempt: next.attempts, error, retryInMinutes: wait }
  );
  return false;
}

/** Its day or month ended before the email was confirmed: the message is no
 * longer true as written. Kept on record, and replaced by one late notice whose
 * words depend only on the first message, so racing copies send the same one. */
async function expire(store: Store, { alert }: Pending, at: Date, send: SendStaffEmail) {
  const { period, keyNow } = periodOf(alert.key)!;
  log.error("ALERT cost alert email expired unsent", { alert: alert.key, used: alert.used });
  await remember(store, alert.key, "expired");
  if ((await remembered(store, keyNow(at))) !== null) return false;
  const when = named(period);
  return raiseOnce(
    {
      key: `${alert.key}/late`,
      subject: `VerifyMzansi: late notice about ${when}: ${alert.title}`,
      title: `Late notice about ${when}`,
      intro: `This warning is about ${when} (UTC), which has ended. Its email was not confirmed as delivered in time, so it may no longer be true: check how things are now. It said: ${alert.title}. ${alert.intro}`,
      used: alert.used,
      closing: alert.closing,
      reason: alert.reason,
    },
    at,
    send
  );
}

/** Raises the alert, or tries its email again when that is due. True when this
 * call tried to send it. */
async function raiseOnce(alert: CostAlert, at: Date, send: SendStaffEmail): Promise<boolean> {
  if (doneHere.has(alert.key) || sending.has(alert.key)) return false;
  sending.add(alert.key);
  try {
    const now = at.getTime();
    const store = await sharedStore();
    const earlier = await remembered(store, alert.key);
    if (earlier === "done") return false;
    if (earlier && periodOf(alert.key)?.isOver(at)) return await expire(store, earlier, at, send);
    if (earlier && earlier.nextAt > now) return false;
    if (!earlier) {
      log.error(`ALERT ${alert.title}`, { alert: alert.key, used: alert.used });
      void import("@sentry/nextjs")
        .then((Sentry) =>
          Sentry.captureMessage(alert.title, { level: "warning", tags: { cost_alert: alert.key } })
        )
        .catch(() => {
          // Reporting must never affect the caller.
        });
    }
    const pending = earlier ?? { alert, attempts: 0, unknown: 0, firstAt: now, nextAt: now };
    await deliver(store, pending, now, send);
    return true;
  } finally {
    sending.delete(alert.key);
  }
}

/**
 * Tries again every alert whose email is not confirmed and is due, whoever
 * raised it. Called every 5 minutes by the operations job, so an alert does not
 * depend on its cause coming back. Never throws; returns how many it tried.
 */
export async function retryPendingAlerts(at: Date, send: SendStaffEmail): Promise<number> {
  const store = await sharedStore();
  const keys = new Set(pendingHere.keys());
  try {
    let cursor: string | undefined;
    do {
      const page = await store?.list?.({ prefix: PENDING_PREFIX, cursor });
      for (const { name } of page?.keys ?? []) keys.add(name.slice(PENDING_PREFIX.length));
      cursor = page && !page.list_complete ? page.cursor : undefined;
    } while (cursor);
  } catch (error) {
    log.warn("Cost alert memory unavailable", { error: reasonOf(error) });
  }
  let tried = 0;
  for (const key of keys) {
    const pending = await remembered(store, key);
    if (pending && pending !== "done" && (await raiseOnce(pending.alert, at, send))) tried++;
  }
  return tried;
}

/** After a send: Resend's count of emails sent today (UTC). True when this
 * call raised the day's alert. */
export async function noteEmailsSentToday(
  count: number,
  now: Date,
  send: SendStaffEmail
): Promise<boolean> {
  if (!Number.isSafeInteger(count) || count < EMAILS_DAILY_ALERT_AT) return false;
  return raiseOnce(
    {
      key: `cost-alert/emails/${dayOf(now)}`,
      subject: `VerifyMzansi: ${count} of ${EMAILS_DAILY_FREE_LIMIT} free emails sent on ${thisDay(now)}`,
      title: "Daily email allowance nearly used",
      intro: `The email provider counts ${count} emails sent on ${thisDay(now)} (UTC). The email provider's free plan sends ${EMAILS_DAILY_FREE_LIMIT} a day; after that, receipts, notices and enquiry emails fail until the daily allowance resets. Sign-up and password emails go through Cloudflare and are not affected.`,
      used: `${count} of ${EMAILS_DAILY_FREE_LIMIT} on ${thisDay(now)}`,
    },
    now,
    send
  );
}

/** Cloudflare's own count of account emails today (./outcome-counts.ts). True
 * when this call raised the day's alert. */
export async function noteAccountEmailsSentToday(
  count: number,
  now: Date,
  send: SendStaffEmail
): Promise<boolean> {
  return raiseOnce(
    {
      key: `cost-alert/account-emails/${dayOf(now)}`,
      subject: `VerifyMzansi: ${count} of ${ACCOUNT_EMAILS_DAILY_LIMIT} sign-up and password emails sent on ${thisDay(now)}`,
      title: "Daily sign-up and password emails nearly used",
      intro: `Cloudflare counts ${count} account emails on ${thisDay(now)} (UTC). It sends ${ACCOUNT_EMAILS_DAILY_LIMIT} a day; after that nobody new can confirm an account or reset a password until the next day. Ask Cloudflare for a higher limit: Email Sending, Settings.`,
      used: `${count} of ${ACCOUNT_EMAILS_DAILY_LIMIT} on ${thisDay(now)}`,
    },
    now,
    send
  );
}

/** Many uploads, enquiries, videos or account emails failed
 * (./outcome-counts.ts). True when this call raised the day's alert for that kind. */
export async function noteFailures(
  failing: Failing,
  now: Date,
  send: SendStaffEmail
): Promise<boolean> {
  return raiseOnce(
    {
      key: `cost-alert/failures-${failing.kind}/${dayOf(now)}`,
      subject: `VerifyMzansi: many failures: ${failing.text}`,
      title: "More failures than usual",
      intro: `Checked on ${thisDay(now)} at ${now.toISOString().slice(11, 16)} UTC. Failed: ${failing.text}.`,
      used: failing.text,
      closing: "See docs/RUNBOOK.md, Failures people meet.",
      reason: "VerifyMzansi tells the support address when many things fail for people.",
    },
    now,
    send
  );
}

/** After the photo counter is saved: this month's (UTC) transformations.
 * True when this call raised one of the month's two alerts. */
export async function notePhotoTransformations(
  count: number,
  now: Date,
  send: SendStaffEmail
): Promise<boolean> {
  if (!Number.isSafeInteger(count) || count < PHOTOS_MONTHLY_ALERT_AT) return false;
  const month = monthOf(now);
  const shown = count.toLocaleString("en-ZA");
  const included = IMAGES_INCLUDED_MONTHLY_TRANSFORMATIONS.toLocaleString("en-ZA");
  const budget = IMAGES_MONTHLY_BUDGET.toLocaleString("en-ZA");
  const used = `about ${shown} in ${thisMonth(now)}; ${included} included, budget ${budget}`;
  if (count >= PHOTOS_BUDGET_ALERT_AT)
    return raiseOnce(
      {
        key: `cost-alert/photos-budget/${month}`,
        subject: `VerifyMzansi: about ${shown} of ${budget} budgeted photo transformations used in ${thisMonth(now)}`,
        title: "Monthly photo budget nearly used",
        intro: `About ${shown} photo transformations are counted in ${thisMonth(now)} (UTC). At ${budget} the website stops making small photo copies until ${nextMonth(now)}, so new photos load slower on phones. Photo uploads go on, and are still billed.`,
        used,
      },
      now,
      send
    );
  return raiseOnce(
    {
      key: `cost-alert/photos/${month}`,
      subject: `VerifyMzansi: about ${shown} photo transformations used in ${thisMonth(now)}`,
      title: "Included photo transformations nearly used",
      intro: `About ${shown} photo transformations are counted in ${thisMonth(now)} (UTC). The plan includes ${included}; each 1,000 after that costs US$0.50. Check that photo uploads still work after ${included}: if they fail, the Cloudflare Images plan is not a paid one.`,
      used,
    },
    now,
    send
  );
}

/** Auth reached its hourly total of sign-in emails and sent none to a person
 * who asked (../foundation/auth-email-limit.ts). True when this call raised
 * the day's alert. */
export async function noteSignInEmailLimit(now: Date, send: SendStaffEmail): Promise<boolean> {
  return raiseOnce(
    {
      key: `cost-alert/sign-in-emails/${dayOf(now)}`,
      subject: "VerifyMzansi: the hourly limit of sign-in emails was reached",
      title: "Hourly sign-in email limit reached",
      intro: `On ${thisDay(now)} (UTC) Supabase sent no email to at least one person who signed up, asked for a new confirmation link or asked to reset a password, because the hourly limit of emails was reached. They were told to try again. If this happens often, raise the limit in Supabase, Authentication, Rate limits, within what the email provider allows.`,
      used: "the whole hourly limit",
    },
    now,
    send
  );
}

/** The video copies job is behind (../foundation/video-copy-jobs.ts): sellers
 * wait for their posts, or a video gave up. True when this call raised the
 * day's alert. */
export async function noteVideosBehind(
  counts: {
    late: number;
    exhausted: number;
    waiting: number;
    active: number;
    delayed: number;
    failed: number;
    oldest_waiting_minutes: number;
  },
  now: Date,
  send: SendStaffEmail
): Promise<boolean> {
  if (counts.late === 0 && counts.exhausted === 0) return false;
  return raiseOnce(
    {
      key: `cost-alert/videos-behind/${dayOf(now)}`,
      subject: `VerifyMzansi: ${counts.late + counts.exhausted} posted videos need attention`,
      title: "Posted videos are waiting too long",
      intro: `Counted on ${thisDay(now)} at ${now.toISOString().slice(11, 16)} UTC: ${counts.late} posted videos still wait for processing (a post held for its video for over 15 minutes, any other for over an hour) and ${counts.exhausted} gave up after 3 tries. A post held for its video cannot be approved until it is processed.`,
      used: `${counts.waiting} waiting, ${counts.active} being processed, ${counts.delayed} delayed because the processor was unavailable, ${counts.failed} failed and waiting for another try, ${counts.exhausted} given up. Longest wait: ${counts.oldest_waiting_minutes} minutes.`,
      closing: "See docs/RUNBOOK.md, Videos waiting or failed.",
      reason: "VerifyMzansi tells the support address when posted videos wait too long.",
    },
    now,
    send
  );
}

/** The video processor's own monthly time (workers/video-copies.ts): one alert
 * at 80%, one when it starts no new video any more. `stopped` is the processor's
 * own answer: it stops a little before 100%, but never at a fixed percentage.
 * True when this call raised one. */
export async function noteVideoBudget(
  {
    usedSeconds,
    budgetSeconds,
    stopped,
  }: { usedSeconds: number; budgetSeconds: number; stopped: boolean },
  now: Date,
  send: SendStaffEmail
): Promise<boolean> {
  const month = thisMonth(now);
  const percent = Math.floor((usedSeconds / budgetSeconds) * 100);
  if (!stopped && !(percent >= 80)) return false;
  return raiseOnce(
    {
      key: `cost-alert/video-budget-${stopped ? "used" : "80"}/${monthOf(now)}`,
      subject: stopped
        ? `VerifyMzansi: video processing stopped for ${month}`
        : `VerifyMzansi: 80% of the video processing time of ${month} used`,
      title: stopped
        ? "Monthly video processing time used up"
        : "Video processing time running low",
      intro: stopped
        ? `A whole new video no longer fits inside the limit of ${month}, so none is processed until ${nextMonth(now)} (UTC). Uploads still work; posts held for their video cannot be approved meanwhile.`
        : `When the limit of ${month} is reached no new video is processed until ${nextMonth(now)} (UTC). Uploads still work; posts held for their video could then not be approved.`,
      used: `${percent}% (${Math.round(usedSeconds / 3600)} of ${Math.round(budgetSeconds / 3600)} hours)`,
      closing: "See docs/RUNBOOK.md, Videos waiting or failed.",
    },
    now,
    send
  );
}

/** File storage passed 5, 7 or 9 GB (./storage-watch.ts): one alert a month for
 * the highest one passed. True when this call raised it. */
export async function noteStorageSize(
  storage: {
    gigabytes: number;
    /** Some buckets could not be read: it is more than this. */
    atLeast?: boolean;
    forecast: { bytesPerDay: number; days: number; fullOn: string | null } | null;
  },
  now: Date,
  send: SendStaffEmail
): Promise<boolean> {
  const { gigabytes, forecast } = storage;
  const passed = STORAGE_ALERTS_AT_GB.filter((at) => gigabytes >= at).at(-1);
  if (!passed) return false;
  const size = `${storage.atLeast ? "at least " : ""}${gigabytes.toFixed(1)}`;
  const cost = Math.max(0, gigabytes - 10) * R2_USD_PER_GB_MONTH;
  return raiseOnce(
    {
      key: `cost-alert/storage-${passed}/${monthOf(now)}`,
      subject: `VerifyMzansi: file storage is at ${size} GB of the free 10 GB`,
      title: `File storage passed ${passed} GB`,
      intro: `On ${thisDay(now)} (UTC) photos, videos, backups and other files take ${size} GB in Cloudflare R2. 10 GB are free; each GB past that costs about US$${R2_USD_PER_GB_MONTH} a month${cost > 0 ? ` (now about US$${cost.toFixed(2)} a month)` : ""}. ${
        forecast
          ? `In the last ${forecast.days} days it grew by about ${((forecast.bytesPerDay * 30) / 1e9).toFixed(1)} GB a month${forecast.fullOn && gigabytes < 10 ? `; at that pace it reaches 10 GB around ${forecast.fullOn}` : ""}.`
          : "There are not enough days, or not enough growth, for a forecast yet."
      } Nothing stops working at 10 GB.`,
      used: `${size} GB`,
    },
    now,
    send
  );
}

/** The storage size could not be read, or not completely, for 3 days: its alerts
 * would stay silent. `incomplete` says what the answer lacked. */
export async function noteStorageUnread(
  days: number,
  incomplete: string | null,
  now: Date,
  send: SendStaffEmail
): Promise<boolean> {
  if (days < 3) return false;
  return raiseOnce(
    {
      key: `cost-alert/storage-unread/${monthOf(now)}`,
      subject: "VerifyMzansi: file storage is no longer measured",
      title: "File storage could not be measured for 3 days",
      intro: `Checked on ${thisDay(now)} (UTC): ${
        incomplete
          ? `Cloudflare's daily answer about how much storage is used is not complete (${incomplete}), so the total is unknown`
          : "Cloudflare did not answer the daily question about how much storage is used"
      }, so the 5, 7 and 9 GB warnings may not arrive. ${
        incomplete
          ? "Check that the bucket is still there; for the backup bucket, also that a new backup exists. If it was retired on purpose, confirm that by adding its name to STORAGE_RETIRED_BUCKETS (docs/RUNBOOK.md, Free-plan cost alerts). Until then it is never left out of the total."
          : "The usual cause is an expired or changed analytics token."
      }`,
      used: "unknown",
    },
    now,
    send
  );
}

/** Forgets the alerts this server copy raised (unit tests only). */
export function resetCostAlertsForTests() {
  doneHere.clear();
  pendingHere.clear();
  sending.clear();
}

/** From video-readiness.ts: the video copies Worker does not call, still runs
 * another release than the website, or its container runs another program. */
const VIDEO_PROBLEMS = {
  silent: [
    "the video processor has not called the website for 30 minutes",
    "no call for 30 minutes",
  ],
  other_version: [
    "the video processor runs another release than the website: its last deploy failed, or one of the two was rolled back alone",
    "another release",
  ],
  other_container: [
    "a video was processed by another container program than this release's. Post a test video that must be converted; the warning ends when that works",
    "another container program",
  ],
} as const;

export async function noteVideoNotReady(
  problem: keyof typeof VIDEO_PROBLEMS,
  now: Date,
  send: SendStaffEmail
): Promise<boolean> {
  return raiseOnce(
    {
      key: `cost-alert/video-not-ready-${problem}/${dayOf(now)}`,
      subject: "VerifyMzansi: video processing is not ready",
      title: "Video processing is not ready",
      intro: `Checked on ${thisDay(now)} at ${now.toISOString().slice(11, 16)} UTC: ${VIDEO_PROBLEMS[problem][0]}. The website itself works and uploads go on; posts held for their video may not be approved until this is fixed.`,
      used: VIDEO_PROBLEMS[problem][1],
      closing: "See docs/RUNBOOK.md, Is video processing ready?",
      reason: "VerifyMzansi tells the support address when video processing is not ready.",
    },
    now,
    send
  );
}
