import { clearTimeout, setTimeout } from 'node:timers';
import { BackendError } from '@backyard-connect/core/server';
import type { AtomicStore, StoreReplacement } from '@backyard-connect/core/server';

export interface MemoryStore extends AtomicStore {
  /** Release this store and its cleanup timer. Subsequent access fails. */
  dispose(): void;
}

export function createMemoryStore(now: () => number = Date.now): MemoryStore {
  const entries = new Map<string, StoreReplacement>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let scheduledAt = Infinity;
  let disposed = false;

  function get(key: string, at = now()): StoreReplacement | undefined {
    if (disposed) throw new BackendError('storage', 'Memory store is disposed');
    const entry = entries.get(key);
    if (!entry || entry.expiresAtMs > at) return entry;
    entries.delete(key);
  }

  function schedule(expiry: number): void {
    if (expiry >= scheduledAt) return;
    clearTimeout(timer);
    const delay = Math.max(1, Math.min(2_147_483_647, expiry - now()));
    scheduledAt = now() + delay;
    timer = setTimeout(sweep, delay).unref();
  }

  function sweep(): void {
    if (disposed) return;
    scheduledAt = Infinity;
    const at = now();
    let earliest = Infinity;
    for (const [key, entry] of entries) {
      if (entry.expiresAtMs <= at) entries.delete(key);
      else earliest = Math.min(earliest, entry.expiresAtMs);
    }
    schedule(earliest);
  }

  return {
    async read(key) { return get(key)?.value ?? null; },

    async compareExchange(key, expected, next) {
      const at = now();
      if ((get(key, at)?.value ?? null) !== expected) return false;
      if (next) {
        if (at >= Math.min(next.expiresAtMs, next.commitBeforeMs ?? Infinity)) return false;
        entries.set(key, { value: next.value, expiresAtMs: next.expiresAtMs });
        schedule(next.expiresAtMs);
      } else {
        entries.delete(key);
      }
      return true;
    },

    dispose() {
      disposed = true;
      clearTimeout(timer);
      entries.clear();
    },
  };
}
