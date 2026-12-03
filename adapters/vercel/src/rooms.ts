import { Buffer } from 'node:buffer';
import { createHash, hkdfSync } from 'node:crypto';
import { createPassphraseVerifier } from '@backyard-connect/core/server';
import { createRoomsHandler } from '@backyard-connect/rooms/server';
import { deploymentBackend, deploymentOrigin, lazyConfiguration, required, route } from './shared.js';
import type { VercelEnvironment } from './shared.js';

function roomsOrigin(env: VercelEnvironment): string {
  const host = env.VERCEL_ENV === 'production' ? env.VERCEL_PROJECT_PRODUCTION_URL : undefined;
  const origin = env.BACKYARD_ROOMS_ORIGIN ?? (host ? 'https://' + host : undefined);
  return deploymentOrigin({ BACKYARD_ROOMS_ORIGIN: origin }, 'BACKYARD_ROOMS_ORIGIN');
}

async function roomsBackend(env: VercelEnvironment, origin: string) {
  // Use one complete credential pair, preferring explicit Upstash settings when supplied.
  const explicitRedis = env.UPSTASH_REDIS_REST_URL !== undefined || env.UPSTASH_REDIS_REST_TOKEN !== undefined;
  const url = required(env, explicitRedis ? 'UPSTASH_REDIS_REST_URL' : 'KV_REST_API_URL');
  const token = required(env, explicitRedis ? 'UPSTASH_REDIS_REST_TOKEN' : 'KV_REST_API_TOKEN');
  const project = env.VERCEL_ENV === 'production' && env.VERCEL_PROJECT_ID ? env.VERCEL_PROJECT_ID : origin;
  const namespace = env.BACKYARD_REDIS_NAMESPACE ??
    'rooms-' + createHash('sha256').update(project).digest('hex').slice(0, 32);
  const legacy = env.BACKYARD_OWNER_VERIFIER !== undefined || env.BACKYARD_GUEST_TOKEN_KEY !== undefined;

  let ownerPassphraseVerifier: string;
  let guestTokenKey: string;
  if (legacy) {
    ownerPassphraseVerifier = required(env, 'BACKYARD_OWNER_VERIFIER');
    guestTokenKey = required(env, 'BACKYARD_GUEST_TOKEN_KEY');
  } else {
    const passphrase = required(env, 'BACKYARD_OWNER_PASSPHRASE');
    // The server-only Redis credential provides key material shared by all workers.
    const scope = JSON.stringify([project, namespace]);
    const material = Buffer.from(hkdfSync('sha256', token, scope, 'backyard.rooms.credentials.v1', 48));
    ownerPassphraseVerifier = await createPassphraseVerifier(passphrase, { salt: material.subarray(0, 16) });
    guestTokenKey = material.subarray(16).toString('base64url');
  }

  return deploymentBackend({
    UPSTASH_REDIS_REST_URL: url,
    UPSTASH_REDIS_REST_TOKEN: token,
    BACKYARD_REDIS_NAMESPACE: namespace,
    BACKYARD_OWNER_VERIFIER: ownerPassphraseVerifier,
    BACKYARD_GUEST_TOKEN_KEY: guestTokenKey,
  });
}

export function createVercelRoomsHandler(env: VercelEnvironment) {
  const configure = lazyConfiguration(async () => {
    const origin = roomsOrigin(env);
    return createRoomsHandler({ origin, ...await roomsBackend(env, origin) });
  });
  return route(configure);
}
