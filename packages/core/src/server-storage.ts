import { randomUUID } from 'node:crypto';

export type BackendErrorCode = 'invalid-input' | 'unauthorized' | 'not-found' | 'occupied' | 'rate-limited' | 'storage';

export class BackendError extends Error {
  constructor(readonly code: BackendErrorCode, message: string, readonly retryAfterMs?: number) {
    super(message);
    this.name = 'BackendError';
  }
}

export interface StoreReplacement {
  value: string;
  expiresAtMs: number;
  /** An optional earlier exclusive deadline for committing this replacement. */
  commitBeforeMs?: number;
}

/**
 * Single-key storage with authoritative reads. Expired entries are absent.
 * Compare the exact value from read(), then replace or delete atomically.
 * Return false on a mismatch or expired commit deadline. Throw if the write outcome is unknown.
 */
export interface AtomicStore {
  read(key: string): Promise<string | null>;
  compareExchange(key: string, expected: string | null, next: StoreReplacement | null): Promise<boolean>;
}

interface Entry<T> {
  revision: string;
  expiresAtMs: number;
  value: T;
}

type Decision<T, R> =
  | { result: R }
  | { result: R; next: null | { value: T; expiresAtMs: number; commitBeforeMs?: number } };

function activeEntry<T>(raw: string | null, now: number): Entry<T> | undefined {
  if (raw === null) return;
  try {
    const entry = JSON.parse(raw) as Entry<T>;
    if (typeof entry.revision === 'string' && Number.isSafeInteger(entry.expiresAtMs) && Object.hasOwn(entry, 'value')) {
      return entry.expiresAtMs > now ? entry : undefined;
    }
  } catch {
    // The caller receives a storage error without exposing the stored data.
  }
  throw new BackendError('storage', 'Invalid stored record');
}

export function records(store: AtomicStore, now: () => number) {
  return {
    async read<T>(key: string): Promise<Entry<T> | undefined> {
      const raw = await store.read(key);
      return activeEntry<T>(raw, now());
    },

    async update<T, R>(key: string, decide: (entry: Entry<T> | undefined, at: number) => Decision<T, R>): Promise<R> {
      for (let attempt = 0; attempt < 32; attempt++) {
        const raw = await store.read(key);
        const at = now();
        const decision = decide(activeEntry<T>(raw, at), at);
        if (!('next' in decision)) return decision.result;
        const next = decision.next;
        const replacement = next && {
          value: JSON.stringify({ revision: randomUUID(), expiresAtMs: next.expiresAtMs, value: next.value }),
          expiresAtMs: next.expiresAtMs,
          ...(next.commitBeforeMs === undefined ? {} : { commitBeforeMs: next.commitBeforeMs }),
        };
        if (await store.compareExchange(key, raw, replacement)) return decision.result;
      }
      throw new BackendError('storage', 'Storage contention exceeded the retry limit');
    },
  };
}

export function integer(value: number, min: number, max: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new BackendError('invalid-input', name + ' is out of range');
  }
  return value;
}
