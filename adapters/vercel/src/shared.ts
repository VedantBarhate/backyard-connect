import { isIP } from 'node:net';
import { createBackend } from '@backyard-connect/core/server';
import { createRedisRestCommand, createRedisStore } from '@backyard-connect/redis';

export type VercelEnvironment = Readonly<Record<string, string | undefined>>;
type Handler = (request: Request) => Promise<Response>;

export function required(env: VercelEnvironment, key: string): string {
  const value = env[key];
  if (!value) throw new Error('Missing ' + key);
  return value;
}

export function deploymentOrigin(env: VercelEnvironment, key: string): string {
  const origin = required(env, key);
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.origin !== origin) throw new Error('Expected an exact HTTPS origin in ' + key);
  return origin;
}

export function deploymentBackend(env: VercelEnvironment) {
  const command = createRedisRestCommand({
    url: required(env, 'UPSTASH_REDIS_REST_URL'),
    token: required(env, 'UPSTASH_REDIS_REST_TOKEN'),
  });
  const store = createRedisStore({ command, namespace: required(env, 'BACKYARD_REDIS_NAMESPACE') });
  const backend = createBackend({
    store,
    ownerPassphraseVerifier: required(env, 'BACKYARD_OWNER_VERIFIER'),
    guestTokenKey: required(env, 'BACKYARD_GUEST_TOKEN_KEY'),
  });
  return { backend, store, rateLimitSubject };
}

function rateLimitSubject(request: Request): string {
  const ip = request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() ?? '';
  return isIP(ip) ? ip : 'unavailable';
}

export function lazyConfiguration<T>(configure: () => T | Promise<T>): () => Promise<T> {
  let configured: Promise<T> | undefined;
  return () => configured ??= Promise.resolve().then(configure).catch((error: unknown) => {
    configured = undefined;
    throw error;
  });
}

export function route(configure: () => Promise<Handler>): Handler {
  return async (request) => {
    let handle: Handler;
    try {
      handle = await configure();
    } catch {
      return Response.json({ error: 'configuration-unavailable' }, {
        status: 503, headers: { 'Cache-Control': 'no-store' },
      });
    }
    return handle(request);
  };
}
