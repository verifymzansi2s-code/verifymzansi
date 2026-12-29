import "server-only";
import { z } from "zod";
import { OUTCOMES, type Outcome } from "@/lib/analytics/outcomes";
import {
  ACCOUNT_EMAILS_DAILY_LIMIT,
  counterStore,
  FAILURE_ALERT,
} from "@/lib/monitoring/free-plan-limits";
import type { SendStaffEmail } from "@/lib/monitoring/cost-alerts";
import { createLogger } from "@/lib/utils/logger";

/**
 * Uploads, enquiries and videos that work or fail, and account emails that
 * arrive or bounce, for the admin home and a staff email when many fail.
 *
 * The first three are counted here, in Cloudflare Workers Analytics Engine
 * (binding OUTCOMES, dataset `verifymzansi_outcomes`): a name from
 * ../analytics/outcomes.ts and a number, kept 3 months, estimated from a
 * sample when there are very many. Account emails (sign-up, password) are sent
 * by Supabase through Cloudflare, which counts them itself. Both are read with
 * the Worker secret CF_ANALYTICS_API_TOKEN (Account Analytics Read), like the
 * traffic card. Never throws; never logs or returns the token.
 */
const log = createLogger("OutcomeCounts");
const API = "https://api.cloudflare.com/client/v4";
const TIMEOUT_MS = 4000;
const DAY_MS = 86_400_000;
/** On a 207: at least one file failed because of the server, not the file. */
export const PARTIAL_FAILURE_HEADER = "X-Partial-Failure";
const CHECKED_KEY = "outcome-counts/checked";
const CHECK_EVERY_SECONDS = 60 * 60;

/** sumIf, not SUM(if(...)): the API refuses a whole-number zero beside a decimal. */
const query = (env: Env) => `SELECT blob1 AS name,
  sumIf(_sample_interval * double1, timestamp > NOW() - INTERVAL '1' DAY) AS day,
  SUM(_sample_interval * double1) AS week
FROM ${env.ENVIRONMENT === "staging" ? "verifymzansi_outcomes_staging" : "verifymzansi_outcomes"}
WHERE timestamp > NOW() - INTERVAL '7' DAY
GROUP BY name
FORMAT JSON`;

const EMAIL_QUERY = `query AccountEmails($account: string!, $start: Date!, $end: Date!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      emailSendingAdaptiveGroups(limit: 1000, filter: { date_geq: $start, date_leq: $end, isLastEvent: 1 }) {
        count
        dimensions { date status }
      }
    }
  }
}`;

type Dataset = {
  writeDataPoint(point: { indexes: string[]; blobs: string[]; doubles: number[] }): void;
};

/** Adds to the counts. Without the binding (tests, local work) nothing happens. */
export async function countOutcomes(counts: Partial<Record<Outcome, number>>): Promise<void> {
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const { env } = await getCloudflareContext({ async: true });
    const dataset = (env as Record<string, unknown>).OUTCOMES as Dataset | undefined;
    for (const [name, count] of Object.entries(counts))
      dataset?.writeDataPoint({ indexes: [name], blobs: [name], doubles: [count] });
  } catch {
    // Not on Cloudflare, or refused: a count is never worth failing for.
  }
}

/** Counts the server's own answer to an upload or an enquiry. Some photos of a
 * group refused (207) is a refusal: the member was told; but a failure when
 * the server itself was the reason (PARTIAL_FAILURE_HEADER). A busy upload is no
 * answer yet: the phone tries again, and counts it itself when every try was
 * busy (post/_lib/server-media-upload.ts). An enquiry is not tried again. */
export async function countAnswer<T extends Response>(
  kind: "upload" | "enquiry",
  response: T
): Promise<T> {
  const { status } = response;
  if (kind === "upload" && status === 503 && response.headers.has("Retry-After")) return response;
  const broken = status >= 500 || response.headers.has(PARTIAL_FAILURE_HEADER);
  const result = broken ? "failed" : status >= 400 || status === 207 ? "refused" : "ok";
  await countOutcomes({ [`${kind}_${result}`]: 1 });
  return response;
}

export type OutcomePeriod = "day" | "week";
export type OutcomeCounts = Record<OutcomePeriod, Record<Outcome, number>>;
/** `sent` counts every email given to Cloudflare, `failed` those not delivered. */
export type AccountEmails = Record<OutcomePeriod, { sent: number; failed: number }>;
export type Reading<T> = { status: "not_connected" | "error" } | { status: "ok"; value: T };

const count = z.coerce.number().nonnegative().transform(Math.round);
const outcomeAnswer = z.object({
  data: z.array(z.object({ name: z.string(), day: count, week: count })).max(1000),
});
const emailAnswer = z.object({
  errors: z.null().optional(),
  data: z.object({
    viewer: z.object({
      accounts: z
        .array(
          z.object({
            emailSendingAdaptiveGroups: z.array(
              z.object({
                count: z.number().int().nonnegative(),
                dimensions: z.object({ date: z.string(), status: z.string() }),
              })
            ),
          })
        )
        .length(1),
    }),
  }),
});

type Env = Record<string, string | undefined>;

async function ask<T>(
  what: string,
  env: Env,
  read: (account: string, headers: Record<string, string>) => Promise<T>
): Promise<Reading<T>> {
  const token = env.CF_ANALYTICS_API_TOKEN;
  const account = env.CF_ACCOUNT_ID;
  if (!token || !account) return { status: "not_connected" };
  try {
    return { status: "ok", value: await read(account, { Authorization: `Bearer ${token}` }) };
  } catch (error) {
    log.warn(`${what} not read`, { error: error instanceof Error ? error.name : "unknown" });
    return { status: "error" };
  }
}

async function answerOf(response: Response) {
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
}

export function readOutcomes(
  env: Env = process.env,
  fetchImpl: typeof fetch = fetch
): Promise<Reading<OutcomeCounts>> {
  return ask("Outcome counts", env, async (account, headers) => {
    const response = await fetchImpl(`${API}/accounts/${account}/analytics_engine/sql`, {
      method: "POST",
      headers,
      body: query(env),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const { data } = outcomeAnswer.parse(await answerOf(response));
    const of = (period: OutcomePeriod) =>
      Object.fromEntries(
        OUTCOMES.map((name) => [name, data.find((row) => row.name === name)?.[period] ?? 0])
      ) as Record<Outcome, number>;
    return { day: of("day"), week: of("week") };
  });
}

/** By UTC date, as Cloudflare's own daily limit counts them. */
export function readAccountEmails(
  now = new Date(),
  env: Env = process.env,
  fetchImpl: typeof fetch = fetch
): Promise<Reading<AccountEmails>> {
  return ask("Account emails", env, async (account, headers) => {
    const today = now.toISOString().slice(0, 10);
    const start = new Date(now.getTime() - 6 * DAY_MS).toISOString().slice(0, 10);
    const response = await fetchImpl(`${API}/graphql`, {
      method: "POST",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify({ query: EMAIL_QUERY, variables: { account, start, end: today } }),
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const rows = emailAnswer.parse(await answerOf(response)).data.viewer.accounts[0]
      .emailSendingAdaptiveGroups;
    const total = (chosen: typeof rows) => ({
      sent: chosen.reduce((sum, row) => sum + row.count, 0),
      failed: chosen
        // "sent" is still on its way; every other state but "delivered" is a failure.
        .filter((row) => !["delivered", "sent"].includes(row.dimensions.status))
        .reduce((sum, row) => sum + row.count, 0),
    });
    return { day: total(rows.filter((row) => row.dimensions.date === today)), week: total(rows) };
  });
}

/** `kind` names the day's alert, so one problem never hides another. */
export type Failing = { kind: "uploads" | "enquiries" | "videos" | "emails"; text: string };

/** What failed too often: in the last 24 hours, or for emails today (UTC), as
 * Cloudflare counts them. Refusals are left out: they are answers, and a robot
 * can make any number of them. */
export function failingNow(
  outcomes: OutcomeCounts["day"] | null,
  emails: AccountEmails["day"] | null
): Failing[] {
  const groups: Array<[Failing["kind"], string, failed: number, all: number]> = [];
  if (outcomes) {
    const n = outcomes;
    const uploads = n.upload_failed + n.upload_no_answer;
    const videos = n.video_failed + n.video_not_started;
    groups.push(
      ["uploads", "uploads in the last 24 hours", uploads, uploads + n.upload_ok],
      [
        "enquiries",
        "enquiries in the last 24 hours",
        n.enquiry_failed,
        n.enquiry_failed + n.enquiry_ok,
      ],
      ["videos", "videos in the last 24 hours", videos, videos + n.video_started + n.video_slow]
    );
  }
  if (emails)
    groups.push(["emails", "sign-up and password emails today", emails.failed, emails.sent]);
  return groups
    .filter(
      ([, , failed, all]) => failed >= FAILURE_ALERT.atLeast && failed >= all * FAILURE_ALERT.share
    )
    .map(([kind, what, failed, all]) => ({ kind, text: `${failed} of ${all} ${what}` }));
}

/** Once an hour, from the operations job: one staff email a day for each
 * kind that fails often, and one when the day's account emails are nearly used up. */
export async function watchOutcomes(
  at: Date,
  send: SendStaffEmail,
  env: Env = process.env,
  fetchImpl: typeof fetch = fetch
): Promise<void> {
  try {
    if (!env.CF_ANALYTICS_API_TOKEN || !env.CF_ACCOUNT_ID) return;
    const store = await counterStore();
    // Without the shared memory this would ask Cloudflare every 5 minutes.
    if (!store || (await store.get(CHECKED_KEY)) !== null) return;
    await store.put(CHECKED_KEY, at.toISOString(), { expirationTtl: CHECK_EVERY_SECONDS });
    const [outcomes, emails] = await Promise.all([
      readOutcomes(env, fetchImpl),
      readAccountEmails(at, env, fetchImpl),
    ]);
    const day = emails.status === "ok" ? emails.value.day : null;
    const failing = failingNow(outcomes.status === "ok" ? outcomes.value.day : null, day);
    const nearLimit = day !== null && day.sent >= ACCOUNT_EMAILS_DAILY_LIMIT * 0.8;
    if (failing.length === 0 && !nearLimit) return;
    const alerts = await import("@/lib/monitoring/cost-alerts");
    for (const failure of failing) await alerts.noteFailures(failure, at, send);
    if (nearLimit) await alerts.noteAccountEmailsSentToday(day.sent, at, send);
  } catch (error) {
    log.warn("Outcome watch stopped", { error: error instanceof Error ? error.name : "unknown" });
  }
}
