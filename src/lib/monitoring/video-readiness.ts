import "server-only";

import { counterStore } from "@/lib/monitoring/free-plan-limits";
import type { SendStaffEmail } from "@/lib/monitoring/cost-alerts";
import { createLogger } from "@/lib/utils/logger";

/**
 * Whether video processing is ready, apart from whether the website is: a
 * release can succeed while the video copies Worker's own deploy fails. The
 * Worker names its version (the release commit it was deployed with) in a
 * header of its 5-minute queue check and of each finished video; the website
 * compares that with its own. Kept in the shared memory:
 * - `video-copies/seen`: the version that called last, and when;
 * - `video-copies/made`: the last video processed, by which version, and
 *   whether the container ran the program that version was deployed with;
 * - `video-copies/converted`: the same for the last video that had to be converted;
 * - `video-copies/mismatch`: the last time another container program answered.
 *   It takes an earlier success back until a video is converted again: a light
 *   copy that went well does not prove that conversions do. A failed video
 *   counts here too when another program answered it.
 * Only what happened since the website's present version went live counts, so
 * a release put back later, or deployed again, has to prove itself again.
 * A header, not a field of the call: an earlier website ignores it, so either
 * can be rolled back alone. Never throws.
 */
const log = createLogger("VideoReadiness");
const KEY = "video-copies/";
const TTL_SECONDS = 90 * 86_400;
/** A call is noted at most this often; the Worker calls every 5 minutes. */
const NOTE_EVERY_MS = 10 * 60_000;
const SILENT_AFTER_MS = 30 * 60_000;
/** The video copies Worker deploys last in a release, after the website. */
const RELEASE_GRACE_MS = 60 * 60_000;
const DAY_MS = 24 * 60 * 60_000;

export const VIDEO_WORKER_VERSION_HEADER = "x-video-worker-version";
/** "current" when the container ran the program its Worker was deployed with. */
export const VIDEO_CONTAINER_HEADER = "x-video-container";
const VERSION = /^[0-9A-Za-z._-]{1,100}$/;

type Note = { version: string; at: string; container?: string };
type Release = { version: string; since: number };

export type VideoReadiness =
  /** Not on Cloudflare, or its shared memory or version could not be read. */
  | { status: "unknown" }
  /** No call for 30 minutes (since `at`), or never. */
  | { status: "silent"; at: string | null }
  /** The Worker runs another release than the website. */
  | { status: "other_version"; at: string }
  /** The right Worker runs, but another container program answered it last (at `at`). */
  | { status: "other_container"; at: string }
  /** The right Worker runs, but has processed no video since this release. */
  | { status: "not_tested" }
  /** It processed a video, but none yet that had to be converted. */
  | { status: "conversion_not_tested"; at: string }
  | { status: "verified"; at: string };

/** The website's own release: RELEASE, the commit its deploy passed on. The
 * version's tag says the same, but is gone once a secret is changed by hand:
 * that makes a new version without one. VERSION also says since when. */
async function release(): Promise<Release | null> {
  try {
    const { getCloudflareContext } = await import("@opennextjs/cloudflare");
    const { env } = await getCloudflareContext({ async: true });
    const own = (env as Record<string, unknown>).VERSION as
      { tag?: unknown; timestamp?: unknown } | undefined;
    const version = (env as Record<string, unknown>).RELEASE || own?.tag;
    if (typeof version !== "string" || !VERSION.test(version)) return null;
    const since = Date.parse(String(own?.timestamp));
    return { version, since: Number.isFinite(since) ? since : 0 };
  } catch {
    return null;
  }
}

/** The release with the moment it went live. A new version went live when it was
 * made; an earlier one that was put back keeps its old date, so then it is the
 * moment it is first seen again. */
async function wentLive(store: Store, own: Release, now: Date): Promise<Release> {
  const last = await read(store, "website");
  if (last?.version === own.version)
    return { ...own, since: Math.max(own.since, Date.parse(last.at)) };
  const putBack = last !== null && own.since <= Date.parse(last.at);
  const since = putBack ? now.getTime() : own.since;
  await write(store, "website", { version: own.version, at: new Date(since).toISOString() });
  return { ...own, since };
}

type Store = NonNullable<Awaited<ReturnType<typeof counterStore>>>;

async function read(store: Store, name: string): Promise<Note | null> {
  const value = await store.get(KEY + name);
  if (!value) return null;
  const note = JSON.parse(value) as Partial<Note> | null;
  return typeof note?.version === "string" && typeof note.at === "string" ? (note as Note) : null;
}

const write = (store: Store, name: string, note: Note) =>
  store.put(KEY + name, JSON.stringify(note), { expirationTtl: TTL_SECONDS });

/** The Worker called (its 5-minute queue check). An earlier Worker names no version. */
export async function noteVideoWorkerSeen(headers: Headers, now = new Date()): Promise<void> {
  try {
    const store = await counterStore();
    if (!store) return;
    const named = headers.get(VIDEO_WORKER_VERSION_HEADER) ?? "";
    const version = VERSION.test(named) ? named : "none";
    const last = await read(store, "seen").catch(() => null);
    if (last?.version === version && now.getTime() - Date.parse(last.at) < NOTE_EVERY_MS) return;
    await write(store, "seen", { version, at: now.toISOString() });
  } catch (error) {
    log.warn("Video Worker's call not noted", { error: String(error) });
  }
}

/** No copy came of a video, but another container program had answered. */
export async function noteWrongContainer(headers: Headers, now = new Date()): Promise<void> {
  try {
    const version = headers.get(VIDEO_WORKER_VERSION_HEADER) ?? "";
    if (headers.get(VIDEO_CONTAINER_HEADER) !== "other" || !VERSION.test(version)) return;
    const store = await counterStore();
    if (store)
      await write(store, "mismatch", { version, at: now.toISOString(), container: "other" });
  } catch (error) {
    log.warn("Another container's answer not noted", { error: String(error) });
  }
}

/** A video's copies were made, checked, stored and recorded. */
export async function noteVideoMade(
  headers: Headers,
  converted: boolean,
  now = new Date()
): Promise<void> {
  try {
    const version = headers.get(VIDEO_WORKER_VERSION_HEADER) ?? "";
    const store = await counterStore();
    if (!store || !VERSION.test(version)) return;
    const container = headers.get(VIDEO_CONTAINER_HEADER) === "current" ? "current" : "other";
    const note = { version, at: now.toISOString(), container };
    await write(store, "made", note);
    if (converted) await write(store, "converted", note);
    if (container === "other") await write(store, "mismatch", note);
  } catch (error) {
    log.warn("Processed video not noted", { error: String(error) });
  }
}

export async function readVideoReadiness(
  now = new Date(),
  own?: Release | null
): Promise<VideoReadiness> {
  try {
    const [store, named] = await Promise.all([counterStore(), own === undefined ? release() : own]);
    if (!store || !named) return { status: "unknown" };
    const website = await wentLive(store, named, now);
    const [seen, made, converted, mismatch] = await Promise.all([
      read(store, "seen"),
      read(store, "made"),
      read(store, "converted"),
      read(store, "mismatch"),
    ]);
    if (!seen || now.getTime() - Date.parse(seen.at) >= SILENT_AFTER_MS)
      return { status: "silent", at: seen?.at ?? null };
    if (seen.version !== website.version) return { status: "other_version", at: seen.at };
    const present = (note: Note | null): note is Note =>
      note?.version === website.version && Date.parse(note.at) >= website.since;
    const proves = (note: Note | null): note is Note =>
      present(note) && note.container === "current";
    const since = proves(converted) ? Date.parse(converted.at) : -Infinity;
    if (present(mismatch) && Date.parse(mismatch.at) >= since)
      return { status: "other_container", at: mismatch.at };
    if (proves(converted)) return { status: "verified", at: converted.at };
    if (proves(made)) return { status: "conversion_not_tested", at: made.at };
    return { status: "not_tested" };
  } catch (error) {
    log.warn("Video readiness not read", { error: String(error) });
    return { status: "unknown" };
  }
}

/**
 * Every 5 minutes, from the operations job, so it needs neither GitHub nor the
 * video Worker: staff get one email a day for each problem while the Worker is
 * silent, still runs another release an hour after the website changed, or got
 * an answer from another container program after that hour (within it, the
 * earlier container may still be finishing: that is told a day later, when no
 * video has been converted since).
 */
export async function watchVideoReadiness(
  now: Date,
  send: SendStaffEmail,
  own?: Release | null
): Promise<VideoReadiness["status"] | null> {
  const named = own === undefined ? await release() : own;
  if (!named) return null;
  const store = await counterStore();
  const website = store ? await wentLive(store, named, now).catch(() => named) : named;
  if (now.getTime() - website.since < RELEASE_GRACE_MS) return null;
  const state = await readVideoReadiness(now, website);
  if (
    state.status === "silent" ||
    state.status === "other_version" ||
    (state.status === "other_container" &&
      (Date.parse(state.at) - website.since >= RELEASE_GRACE_MS ||
        now.getTime() - Date.parse(state.at) >= DAY_MS))
  ) {
    const { noteVideoNotReady } = await import("@/lib/monitoring/cost-alerts");
    await noteVideoNotReady(state.status, now, send);
  }
  return state.status;
}
