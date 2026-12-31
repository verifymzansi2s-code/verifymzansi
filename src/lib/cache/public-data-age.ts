import { AsyncLocalStorage } from "node:async_hooks";

/**
 * One age for public data that passes through several caches (the database read
 * cache, the page data cache, each server copy's memory, the public API cache).
 *
 * Each cache used to start its own clock when it stored an answer, so their
 * limits added up. Now an answer carries the time its oldest part was read from
 * the database, and every cache counts from that time:
 *
 * - a cache reports the read time of what it serves with `noteDataReadAt`;
 * - a cache that stores a combined answer runs the read in `withDataAge` and
 *   stores the oldest time reported inside it;
 * - `isFreshEnough` also applies the limit of every cache around the caller, so
 *   an inner cache never hands over data the outer one may no longer serve.
 */
interface DataAgeScope {
  readAt: number;
  maxAgeMs: number;
}

/** One value per server copy, shared by the middleware and page bundles (each
 * bundle has its own copy of a module's variables). */
export function perServerCopy<T>(name: string, create: () => T): T {
  const store = globalThis as unknown as Record<symbol, T | undefined>;
  const key = Symbol.for(`verifymzansi.cache.${name}`);
  return (store[key] ??= create());
}

const scopes = perServerCopy("data-age", () => new AsyncLocalStorage<DataAgeScope>());

/** Reports when the data being served was read from the database. */
export function noteDataReadAt(readAt: number): void {
  const scope = scopes.getStore();
  if (scope && readAt < scope.readAt) scope.readAt = readAt;
}

/** Whether data read at `readAt` may still be served, here and by every cache
 * around this read. */
export function isFreshEnough(readAt: number, maxAgeMs: number, now = Date.now()): boolean {
  return now - readAt < Math.min(maxAgeMs, scopes.getStore()?.maxAgeMs ?? Infinity);
}

/** Runs a read and gives its answer with the time its oldest part was read: the
 * start of this read, or earlier when a cache inside it answered. */
export async function withDataAge<T>(
  maxAgeMs: number,
  read: () => Promise<T>
): Promise<{ value: T; readAt: number }> {
  const scope: DataAgeScope = {
    readAt: Date.now(),
    maxAgeMs: Math.min(maxAgeMs, scopes.getStore()?.maxAgeMs ?? Infinity),
  };
  const value = await scopes.run(scope, read);
  noteDataReadAt(scope.readAt);
  return { value, readAt: scope.readAt };
}
