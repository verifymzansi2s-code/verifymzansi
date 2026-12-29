import "server-only";
import { z } from "zod";
import { createLogger } from "@/lib/utils/logger";
import { noteStorageSize, noteStorageUnread } from "./cost-alerts";
import { counterStore, STORAGE_ALERTS_AT_GB } from "./free-plan-limits";

/**
 * Once a day, the size of everything in Cloudflare R2 (photos, videos and their
 * copies, private files), with a staff email at 5, 7 and 9 GB of the 10 GB that
 * are free each month (./cost-alerts.ts) and a growth forecast from the sizes of
 * the last 30 days, kept in KV. Read with the analytics token the admin home
 * already uses (CF_ANALYTICS_API_TOKEN, Account Analytics Read); without it
 * nothing is measured, and the admin home says "Not connected". Started by the
 * 5-minute operations job; never throws.
 *
 * A total counts only when it is complete: a recent size (zero is one) for the
 * site's own two buckets, for those named in STORAGE_WATCH_BUCKETS (the database
 * backups) and for every other bucket ever seen. No bucket is left out because it
 * went silent: only its name in STORAGE_RETIRED_BUCKETS confirms that it is gone.
 * Otherwise the last complete total stays, marked as not complete, the forecast
 * never sees the partial one, and it is asked again every hour. The size says
 * nothing about how new the backups are: that has its own checks (RUNBOOK).
 * https://developers.cloudflare.com/r2/platform/metrics-analytics/
 */
const ENDPOINT = "https://api.cloudflare.com/client/v4/graphql";
const HISTORY_KEY = "storage-watch/history";
const CHECKED_KEY = "storage-watch/checked";
const HISTORY_DAYS = 30;
/** A size older than this is not today's. Cloudflare documents no interval. */
const FRESH_HOURS = 30;
/** A total older than this is no longer today's or yesterday's: the job stopped. */
const CURRENT_DAYS = 2;
const ROW_LIMIT = 10_000;
const HOUR = 60 * 60;
const DAY_MS = 86_400_000;
/** R2 counts in decimal gigabytes here: the earlier, safer reading of "10 GB". */
const GB = 1e9;
const log = createLogger("StorageWatch");

const QUERY = `query Storage($account: string!, $since: Time!, $now: Time!) {
  viewer {
    accounts(filter: { accountTag: $account }) {
      r2StorageAdaptiveGroups(limit: ${ROW_LIMIT}, filter: { datetime_geq: $since, datetime_leq: $now }, orderBy: [datetime_DESC]) {
        max { payloadSize metadataSize }
        dimensions { bucketName datetime }
      }
    }
  }
}`;
const bytes = z.number().nonnegative();
const answer = z.object({
  data: z.object({
    viewer: z.object({
      accounts: z
        .array(
          z.object({
            r2StorageAdaptiveGroups: z
              .array(
                z.object({
                  max: z.object({ payloadSize: bytes, metadataSize: bytes }),
                  dimensions: z.object({ bucketName: z.string(), datetime: z.string() }),
                })
              )
              .min(1),
          })
        )
        .length(1),
    }),
  }),
  errors: z.null().optional(),
});
/** Bytes by day (UTC), the day measuring began, when each bucket was last seen,
 * and since when, and why, there is no complete size. */
const historySchema = z.object({
  since: z.iso.date(),
  days: z.record(z.iso.date(), bytes),
  buckets: z.record(z.string(), z.string()).default({}),
  problem: z.object({ since: z.iso.date(), reason: z.string().nullable() }).optional(),
});
type History = z.infer<typeof historySchema>;

/** The answer does not hold every bucket: `known` is only the least there is.
 * A bucket `seen` in it is expected from then on, as after a complete one. */
class IncompleteReading extends Error {
  override name = "IncompleteReading";
  constructor(
    message: string,
    readonly known: number,
    readonly seen: History["buckets"]
  ) {
    super(message);
  }
}

/** Every bucket's newest size of the last hours. Throws when it cannot be read. */
async function readBuckets(token: string, account: string, now: number, fetchImpl: typeof fetch) {
  const response = await fetchImpl(ENDPOINT, {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({
      query: QUERY,
      variables: {
        account,
        since: new Date(now - FRESH_HOURS * HOUR * 1000).toISOString(),
        now: new Date(now).toISOString(),
      },
    }),
    signal: AbortSignal.timeout(8000),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const rows = answer.parse(await response.json()).data.viewer.accounts[0].r2StorageAdaptiveGroups;
  const newest = new Map<string, { at: string; size: number }>();
  for (const { max, dimensions } of rows) {
    const seen = newest.get(dimensions.bucketName);
    if (!seen || dimensions.datetime > seen.at)
      newest.set(dimensions.bucketName, {
        at: dimensions.datetime,
        size: max.payloadSize + max.metadataSize,
      });
  }
  return { newest, truncated: rows.length >= ROW_LIMIT };
}

/** The total of a complete answer; throws IncompleteReading for any other. */
function totalOf(
  { newest, truncated }: Awaited<ReturnType<typeof readBuckets>>,
  { own, retired }: { own: string[]; retired: string[] },
  seen: History["buckets"],
  now: number
) {
  const recent = [...newest].filter(
    ([, { at }]) => Date.parse(at) >= now - FRESH_HOURS * HOUR * 1000
  );
  const total = recent.reduce((sum, [, { size }]) => sum + size, 0);
  // Cloudflare puts a jurisdiction and "_" before the name ("eu_photos"); a
  // bucket's own name never holds a "_".
  const is = (bucket: string, name: string) => bucket === name || bucket.endsWith(`_${name}`);
  const has = (name: string) => recent.some(([bucket]) => is(bucket, name));
  const expected = Object.keys(seen).filter((bucket) => !retired.some((name) => is(bucket, name)));
  const missing = [...new Set([...own, ...expected])].filter((name) => !has(name));
  const all = Object.fromEntries([
    ...expected.map((name) => [name, seen[name]]),
    ...recent.map(([name, { at }]) => [name, at]),
  ]);
  if (truncated) throw new IncompleteReading("Cloudflare's answer was cut short", total, all);
  if (missing.length)
    throw new IncompleteReading(`no recent size for ${missing.join(", ")}`, total, all);
  return { total, seen: all };
}

export type StorageWatchState =
  | { status: "not_connected" | "error" }
  | { status: "not_measured"; reason?: string }
  | {
      status: "ok";
      bytes: number;
      day: string;
      /** Since when newer sizes are missing, and why when Cloudflare's answer said. */
      incomplete?: { since: string; reason: string | null };
    };

const names = (list: string | undefined) => (list ?? "").split(/[\s,]+/).filter(Boolean);

const connection = (env: Record<string, string | undefined>) => {
  const token = env.CF_ANALYTICS_API_TOKEN;
  const account = env.CF_ACCOUNT_ID;
  const own = [env.R2_PUBLIC_BUCKET, env.R2_PRIVATE_BUCKET].filter((name) => !!name) as string[];
  return token && account && /^[0-9a-f]{32}$/.test(account) && own.length === 2
    ? {
        token,
        account,
        own: [...own, ...names(env.STORAGE_WATCH_BUCKETS)],
        retired: names(env.STORAGE_RETIRED_BUCKETS),
      }
    : null;
};

/** The last complete total, and whether newer ones are missing, for the admin
 * home. Never throws. */
export async function readStorageWatch(
  env: Record<string, string | undefined> = process.env,
  now = new Date()
): Promise<StorageWatchState> {
  if (!connection(env)) return { status: "not_connected" };
  try {
    const store = await counterStore();
    if (!store) return { status: "error" };
    const kept = historySchema.safeParse(JSON.parse((await store.get(HISTORY_KEY)) ?? "null"));
    const last = kept.success ? Object.entries(kept.data.days).sort().at(-1) : undefined;
    const problem = kept.data?.problem;
    if (!last)
      return { status: "not_measured", ...(problem?.reason ? { reason: problem.reason } : {}) };
    const dayAfter = Date.parse(last[0]) + DAY_MS;
    const incomplete =
      problem ??
      (now.getTime() >= dayAfter + CURRENT_DAYS * DAY_MS
        ? { since: new Date(dayAfter).toISOString().slice(0, 10), reason: null }
        : undefined);
    return { status: "ok", day: last[0], bytes: last[1], ...(incomplete ? { incomplete } : {}) };
  } catch {
    return { status: "error" };
  }
}

/**
 * Growth per day (the least-squares line through the kept days) and when it
 * reaches 10 GB. Null with fewer than 7 days between the first and last one, or
 * when storage does not grow: a forecast from less would mislead.
 */
export function forecastStorage(days: Record<string, number>, freeBytes = 10 * GB) {
  const points = Object.entries(days)
    .map(([day, size]) => ({ x: Date.parse(day) / DAY_MS, y: size }))
    .sort((a, b) => a.x - b.x);
  const last = points.at(-1);
  if (!last || last.x - points[0].x < 7) return null;
  const mean = (pick: (p: { x: number; y: number }) => number) =>
    points.reduce((sum, p) => sum + pick(p), 0) / points.length;
  const [mx, my] = [mean((p) => p.x), mean((p) => p.y)];
  const perDay = mean((p) => (p.x - mx) * (p.y - my)) / mean((p) => (p.x - mx) ** 2);
  if (!(perDay > 0)) return null;
  const left = Math.max(0, (freeBytes - last.y) / perDay);
  return {
    bytesPerDay: perDay,
    days: points.length,
    // Beyond a year the line says nothing useful.
    fullOn: left <= 365 ? new Date((last.x + left) * DAY_MS).toISOString().slice(0, 10) : null,
  };
}

/** Measures at most once a day (once an hour while it cannot). Returns the bytes it read, or null. */
export async function watchStorage(
  at: Date,
  send: Parameters<typeof noteStorageSize>[2],
  env: Record<string, string | undefined> = process.env,
  fetchImpl: typeof fetch = fetch
): Promise<number | null> {
  const connected = connection(env);
  if (!connected) return null;
  const { token, account } = connected;
  try {
    const store = await counterStore();
    const day = at.toISOString().slice(0, 10);
    // Without the shared memory this would ask Cloudflare every 5 minutes.
    if (!store || (await store.get(CHECKED_KEY)) === day) return null;
    if ((await store.get(`${CHECKED_KEY}-failed`)) !== null) return null;
    const kept = historySchema.safeParse(JSON.parse((await store.get(HISTORY_KEY)) ?? "null"));
    const history: History = kept.success ? kept.data : { since: day, days: {}, buckets: {} };
    const save = (next: History) =>
      store.put(HISTORY_KEY, JSON.stringify(next), { expirationTtl: 90 * 24 * HOUR });
    let size: number;
    let buckets: History["buckets"];
    try {
      const read = await readBuckets(token, account, at.getTime(), fetchImpl);
      ({ total: size, seen: buckets } = totalOf(read, connected, history.buckets, at.getTime()));
    } catch (error) {
      const incomplete = error instanceof IncompleteReading ? error : null;
      log.warn("Storage size could not be read", {
        error: error instanceof Error ? error.message.slice(0, 200) : "unknown",
      });
      await store.put(`${CHECKED_KEY}-failed`, day, { expirationTtl: HOUR });
      // The last complete total stays, for as long as it takes.
      const reason = incomplete?.message ?? null;
      await save({
        ...history,
        buckets: incomplete?.seen ?? history.buckets,
        problem: {
          since: history.problem?.since ?? day,
          reason: reason ?? history.problem?.reason ?? null,
        },
      });
      const lastRead = Object.keys(history.days).sort().at(-1) ?? history.since;
      const blindDays = Math.floor((Date.parse(day) - Date.parse(lastRead)) / DAY_MS);
      await noteStorageUnread(blindDays, reason, at, send);
      // What is there already passes a limit: true whatever the rest adds.
      if (incomplete && incomplete.known >= STORAGE_ALERTS_AT_GB[0] * GB) {
        const forecast = forecastStorage(history.days);
        await noteStorageSize(
          { gigabytes: incomplete.known / GB, atLeast: true, forecast },
          at,
          send
        );
      }
      return null;
    }
    const oldest = new Date(at.getTime() - HISTORY_DAYS * DAY_MS).toISOString().slice(0, 10);
    const days = Object.fromEntries(
      Object.entries({ ...history.days, [day]: size }).filter(([d]) => d >= oldest)
    );
    await save({ since: history.since, days, buckets });
    await store.put(CHECKED_KEY, day, { expirationTtl: 2 * 24 * HOUR });
    const forecast = forecastStorage(days);
    log.info("Storage size", { bytes: size, ...forecast });
    if (size >= STORAGE_ALERTS_AT_GB[0] * GB)
      await noteStorageSize({ gigabytes: size / GB, forecast }, at, send);
    return size;
  } catch (error) {
    log.warn("Storage watch stopped", {
      error: error instanceof Error ? error.message.slice(0, 100) : "unknown",
    });
    return null;
  }
}
