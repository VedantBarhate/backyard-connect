import { Buffer } from 'node:buffer';
import { createHash, hkdfSync } from 'node:crypto';
import { isIP } from 'node:net';
import { createBackend, createPassphraseVerifier } from '@backyard-connect/core/server';
import { createRedisRestCommand, createRedisStore } from '@backyard-connect/redis';
import { deploymentTurnIssuer } from './turn.js';

export type VercelEnvironment = Readonly<Record<string, string | undefined>>;
type Model = 'rooms' | 'federation';
type Handler = (request: Request) => Promise<Response>;

const originKeys = { rooms: 'BACKYARD_ROOMS_ORIGIN', federation: 'BACKYARD_FEDERATION_ORIGIN' } as const;

export function required(env: VercelEnvironment, key: string): string {
  const value = env[key];
  if (!value) throw new Error('Missing ' + key);
  return value;
}

export function deploymentOrigin(env: VercelEnvironment, model: Model): string {
  const key = originKeys[model];
  const host = env.VERCEL_ENV === 'production' && env.VERCEL_PROJECT_PRODUCTION_URL;
  const origin = env[key] ?? (host ? 'https://' + host : required(env, key));
  const url = new URL(origin);
  if (url.protocol !== 'https:' || url.origin !== origin) throw new Error('Expected an exact HTTPS origin in ' + key);
  return origin;
}

async function deploymentCredentials(env: VercelEnvironment, token: string, scope: string, model: Model) {
  if (env.BACKYARD_OWNER_VERIFIER !== undefined || env.BACKYARD_GUEST_TOKEN_KEY !== undefined) {
    return {
      ownerPassphraseVerifier: required(env, 'BACKYARD_OWNER_VERIFIER'),
      guestTokenKey: required(env, 'BACKYARD_GUEST_TOKEN_KEY'),
    };
  }

  const passphrase = required(env, 'BACKYARD_OWNER_PASSPHRASE');
  // The server-only Redis credential provides key material shared by all workers.
  const info = 'backyard.' + model + '.credentials.v1';
  const material = Buffer.from(hkdfSync('sha256', token, scope, info, 48));
  return {
    ownerPassphraseVerifier: await createPassphraseVerifier(passphrase, { salt: material.subarray(0, 16) }),
    guestTokenKey: material.subarray(16).toString('base64url'),
  };
}

export async function deploymentBackend(env: VercelEnvironment, origin: string, model: Model) {
  // Use one complete credential pair, preferring explicit Upstash settings when supplied.
  const explicitRedis = env.UPSTASH_REDIS_REST_URL !== undefined || env.UPSTASH_REDIS_REST_TOKEN !== undefined;
  const url = required(env, explicitRedis ? 'UPSTASH_REDIS_REST_URL' : 'KV_REST_API_URL');
  const token = required(env, explicitRedis ? 'UPSTASH_REDIS_REST_TOKEN' : 'KV_REST_API_TOKEN');
  const project = env.VERCEL_ENV === 'production' && env.VERCEL_PROJECT_ID ? env.VERCEL_PROJECT_ID : origin;
  const namespace = env.BACKYARD_REDIS_NAMESPACE ??
    model + '-' + createHash('sha256').update(project).digest('hex').slice(0, 32);
  const store = createRedisStore({ command: createRedisRestCommand({ url, token }), namespace });
  const credentials = await deploymentCredentials(env, token, JSON.stringify([project, namespace]), model);
  const backend = createBackend({ store, ...credentials });
  const issueTurn = deploymentTurnIssuer(env);
  return { backend, store, rateLimitSubject, ...(issueTurn ? { issueTurn } : {}) };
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
