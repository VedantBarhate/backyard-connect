import { Buffer } from 'node:buffer';
import { digest } from './server-credentials.js';
import { BackendError, integer, records } from './server-storage.js';
import type { AtomicStore } from './server-storage.js';

export interface RateLimitPolicy {
  limit: number;
  windowMs: number;
}

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterMs: number;
}

export function validateRatePolicy(policy: RateLimitPolicy): void {
  integer(policy.limit, 1, 10_000, 'Rate limit');
  integer(policy.windowMs, 1, 86_400_000, 'Rate limit window');
}

export function validateRateSubject(subject: unknown): asserts subject is string {
  if (typeof subject !== 'string' || subject.length === 0 || Buffer.byteLength(subject, 'utf8') > 128) {
    throw new BackendError('invalid-input', 'Rate limit subject must be between 1 and 128 UTF-8 bytes');
  }
}

/** Fixed window starting at the first accepted attempt for a scope and subject. */
export function createRateLimiter(store: AtomicStore, now: () => number = Date.now) {
  const storage = records(store, now);
  return async (scope: string, subject: string, policy: RateLimitPolicy): Promise<RateLimitResult> => {
    if (typeof scope !== 'string' || scope.length < 1 || scope.length > 64 || /[^a-z0-9-]/.test(scope)) {
      throw new BackendError('invalid-input', 'Invalid rate limit scope');
    }
    validateRateSubject(subject);
    validateRatePolicy(policy);
    const { limit, windowMs } = policy;
    return storage.update<number, RateLimitResult>('rate:' + scope + ':' + digest(subject), (entry, at) => {
      const count = entry?.value ?? 0;
      const expiresAtMs = entry?.expiresAtMs ?? at + windowMs;
      if (count >= limit) {
        return { result: { allowed: false, remaining: 0, retryAfterMs: expiresAtMs - at } };
      }
      return {
        result: { allowed: true, remaining: limit - count - 1, retryAfterMs: 0 },
        next: { value: count + 1, expiresAtMs },
      };
    });
  };
}
