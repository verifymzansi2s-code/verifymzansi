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
 * A total counts only when it is complete: a recent size for the site's own two
 * buckets and for every other bucket seen in the last week. Otherwise the last
 * complete total stays, the forecast never sees the partial one, and it is asked
 * again every hour.
 * https://developers.cloudflare.com/r2/platform/metrics-analytics/
 */
const ENDPOINT = "https://api.cloudflare.com/client/v4/graphql";
const HISTORY_KEY = "storage-watch/history";
const CHECKED_KEY = "storage-watch/checked";
const HISTORY_DAYS = 30;
/** A size older than this is not today's. Cloudflare documents no interval. */
const FRESH_HOURS = 30;
/** Another bucket that is gone this long was deleted; the site's own never are. */
const RETIRED_AFTER_DAYS = 7;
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
/** Bytes by day (UTC), the day measuring began, and when each bucket was last seen. */
const historySchema = z.object({
  since: z.iso.date(),
  days: z.record(z.iso.date(), bytes),
  buckets: z.record(z.string(), z.string()).default({}),
});
type History = z.infer<typeof historySchema>;

/** The answer does not hold every bucket: `known` is only the least there is. */
class IncompleteReading extends Error {
  override name = "IncompleteReading";
  constructor(
    message: string,
    readonly known: number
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
  own: string[],
  seen: History["buckets"],
  now: number
) {
  const recent = [...newest].filter(
    ([, { at }]) => Date.parse(at) >= now - FRESH_HOURS * HOUR * 1000
  );
  const total = recent.reduce((sum, [, { size }]) => sum + size, 0);
  // Cloudflare puts a jurisdiction and "_" before the name ("eu_photos"); a
  // bucket's own name never holds a "_".
  const has = (name: string) => recent.some(([b]) => b === name || b.endsWith(`_${name}`));
  const expected = Object.entries(seen)
    .filter(([, at]) => now - Date.parse(at) < RETIRED_AFTER_DAYS * DAY_MS)
    .map(([name]) => name);
  const missing = [...new Set([...own, ...expected])].filter((name) => !has(name));
  if (truncated) throw new IncompleteReading("Cloudflare's answer was cut short", total);
  if (missing.length)
    throw new IncompleteReading(`no recent size for ${missing.join(", ")}`, total);
  return { total, seen: Object.fromEntries(recent.map(([name, { at }]) => [name, at])) };
}

export type StorageWatchState =
  | { status: "not_connected" | "error" | "not_measured" }
  | { status: "ok"; bytes: number; day: string };

const connection = (env: Record<string, string | undefined>) => {
  const token = env.CF_ANALYTICS_API_TOKEN;
  const account = env.CF_ACCOUNT_ID;
  const own = [env.R2_PUBLIC_BUCKET, env.R2_PRIVATE_BUCKET].filter((name) => !!name) as string[];
  return token && account && /^[0-9a-f]{32}$/.test(account) && own.length === 2
    ? { token, account, own }
    : null;
};

/** The last complete total, for the admin home. Never throws. */
export async function readStorageWatch(
  env: Record<string, string | undefined> = process.env
): Promise<StorageWatchState> {
  if (!connection(env)) return { status: "not_connected" };
  try {
    const store = await counterStore();
    if (!store) return { status: "error" };
    const kept = historySchema.safeParse(JSON.parse((await store.get(HISTORY_KEY)) ?? "null"));
    const last = kept.success ? Object.entries(kept.data.days).sort().at(-1) : undefined;
    return last ? { status: "ok", day: last[0], bytes: last[1] } : { status: "not_measured" };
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
  const { token, account, own } = connected;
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
      ({ total: size, seen: buckets } = totalOf(read, own, history.buckets, at.getTime()));
    } catch (error) {
      const incomplete = error instanceof IncompleteReading ? error : null;
      log.warn("Storage size could not be read", {
        error: error instanceof Error ? error.message.slice(0, 200) : "unknown",
      });
      await store.put(`${CHECKED_KEY}-failed`, day, { expirationTtl: HOUR });
      if (!kept.success) await save(history);
      const lastRead = Object.keys(history.days).sort().at(-1) ?? history.since;
      const blindDays = Math.floor((Date.parse(day) - Date.parse(lastRead)) / DAY_MS);
      await noteStorageUnread(blindDays, incomplete?.message ?? null, at, send);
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
