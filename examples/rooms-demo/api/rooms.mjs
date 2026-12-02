import { isIP } from 'node:net';
import process from 'node:process';
import { createBackend } from '@backyard-connect/core/server';
import { createRedisRestCommand, createRedisStore } from '@backyard-connect/redis';
import { createRoomsHandler } from '@backyard-connect/rooms/server';

let handler;
function buildHandler() {
  const env = process.env;
  if (!env.BACKYARD_ROOMS_ORIGIN?.startsWith('https://')) throw new Error('Configure the public HTTPS origin');
  const command = createRedisRestCommand({ url: env.UPSTASH_REDIS_REST_URL, token: env.UPSTASH_REDIS_REST_TOKEN });
  const store = createRedisStore({ command, namespace: env.BACKYARD_REDIS_NAMESPACE });
  const backend = createBackend({ store, ownerPassphraseVerifier: env.BACKYARD_OWNER_VERIFIER, guestTokenKey: env.BACKYARD_GUEST_TOKEN_KEY });
  return createRoomsHandler({
    backend, store, origin: env.BACKYARD_ROOMS_ORIGIN,
    rateLimitSubject(request) {
      const ip = request.headers.get('x-vercel-forwarded-for')?.split(',')[0]?.trim() ?? '';
      return isIP(ip) ? ip : 'unavailable';
    },
  });
}

export default {
  fetch(request) {
    try {
      handler ??= buildHandler();
      return handler(request);
    } catch {
      return globalThis.Response.json({ error: 'configuration-unavailable' }, {
        status: 503, headers: { 'Cache-Control': 'no-store' },
      });
    }
  },
};
