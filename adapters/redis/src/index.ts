import { BackendError } from '@backyard-connect/core/server';
import type { AtomicStore } from '@backyard-connect/core/server';

export type RedisCommand = (args: readonly string[]) => Promise<unknown>;

export interface RedisOptions {
  command: RedisCommand;
  /** Deployment-isolated prefix. Use a separate namespace for tests. */
  namespace: string;
}

const READ = "return redis.call('GET', KEYS[1])";
const COMPARE_EXCHANGE = `
local current = redis.call('GET', KEYS[1])
if ARGV[1] == 'missing' then
  if current ~= false then return 0 end
elseif current ~= ARGV[2] then
  return 0
end
if ARGV[3] == 'delete' then
  redis.call('DEL', KEYS[1])
else
  local time = redis.call('TIME')
  local now = tonumber(time[1]) * 1000 + math.floor(tonumber(time[2]) / 1000)
  if now >= tonumber(ARGV[6]) then return 0 end
  redis.call('SET', KEYS[1], ARGV[4], 'PXAT', ARGV[5])
end
return 1
`;

/** Use a client that routes EVAL to the authoritative primary. */
export function createRedisStore({ command, namespace }: RedisOptions): AtomicStore {
  if (typeof namespace !== 'string' || namespace.length < 1 || namespace.length > 64 || /[^A-Za-z0-9_-]/.test(namespace)) {
    throw new BackendError('invalid-input', 'Invalid Redis namespace');
  }
  const prefix = 'backyard:v1:' + namespace + ':';
  async function evaluate(script: string, key: string, args: string[] = []): Promise<unknown> {
    try {
      return await command(['EVAL', script, '1', prefix + key, ...args]);
    } catch {
      throw new BackendError('storage', 'Redis command failed or its outcome is unknown');
    }
  }

  return {
    async read(key) {
      const result = await evaluate(READ, key);
      if (result === null || typeof result === 'string') return result;
      throw new BackendError('storage', 'Unexpected Redis read reply');
    },

    async compareExchange(key, expected, next) {
      const result = await evaluate(COMPARE_EXCHANGE, key, [
        expected === null ? 'missing' : 'present', expected ?? '',
        next ? 'write' : 'delete', next?.value ?? '',
        next ? String(next.expiresAtMs) : '',
        next ? String(Math.min(next.expiresAtMs, next.commitBeforeMs ?? Infinity)) : '',
      ]);
      if (result === 0 || result === 1) return result === 1;
      throw new BackendError('storage', 'Unexpected Redis compare-exchange reply');
    },
  };
}

export interface RedisRestOptions {
  url: string;
  token: string;
  timeoutMs?: number;
  fetch?: typeof globalThis.fetch;
}

/** HTTPS REST command client for a server-configured Upstash endpoint. */
export function createRedisRestCommand(options: RedisRestOptions): RedisCommand {
  let url: URL;
  try { url = new URL(options.url); }
  catch { throw new BackendError('invalid-input', 'Invalid Redis REST URL'); }
  if (url.protocol !== 'https:' || url.username || url.password || url.search || url.hash || url.pathname !== '/') {
    throw new BackendError('invalid-input', 'Redis REST URL must be an HTTPS origin');
  }
  const token = options.token;
  if (typeof token !== 'string' || token.length === 0 || token.length > 4096 || /[^\x21-\x7e]/.test(token)) {
    throw new BackendError('invalid-input', 'Invalid Redis REST credential');
  }
  const timeout = options.timeoutMs ?? 4000;
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 30_000) {
    throw new BackendError('invalid-input', 'Redis REST timeout is out of range');
  }
  const fetchCommand = options.fetch ?? globalThis.fetch;
  return async (args) => {
    try {
      const response = await fetchCommand(url, {
        method: 'POST',
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
        redirect: 'error',
        signal: AbortSignal.timeout(timeout),
      });
      if (!response.ok) throw new Error();
      const json: unknown = await response.json();
      if (!json || typeof json !== 'object' || !('result' in json) || ('error' in json && json.error)) throw new Error();
      return json.result;
    } catch {
      throw new BackendError('storage', 'Redis REST command failed or its outcome is unknown');
    }
  };
}
