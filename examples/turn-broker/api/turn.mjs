import process from 'node:process';
import { createRedisRestCommand, createRedisStore } from '@backyard-connect/redis';
import { json } from '@backyard-connect/signaling/server';
import { createTurnBroker } from '../broker.mjs';
import { createProjectTokenVerifier } from '../verify.mjs';

let handler;

export default {
  async fetch(request) {
    try {
      const env = process.env;
      if (!handler) {
        if (env.VERCEL_ENV !== 'production' || !env.VERCEL_PROJECT_PRODUCTION_URL || !env.VERCEL_PROJECT_ID) {
          throw new Error('The broker requires a production deployment');
        }
        const audience = 'https://' + env.VERCEL_PROJECT_PRODUCTION_URL + '/api/turn';
        const projectIds = (env.BACKYARD_TURN_PROJECTS ?? '').split(',').map((value) => value.trim()).filter(Boolean);
        const store = createRedisStore({
          command: createRedisRestCommand({ url: env.KV_REST_API_URL, token: env.KV_REST_API_TOKEN }),
          namespace: 'turn-broker-' + env.VERCEL_PROJECT_ID,
        });
        handler = createTurnBroker({
          projectIds, store, keyId: env.CLOUDFLARE_TURN_KEY_ID, keySecret: env.CLOUDFLARE_TURN_KEY_SECRET,
          verify: createProjectTokenVerifier(audience),
        });
      }
      return await handler(request);
    } catch {
      return json({ error: 'configuration-unavailable' }, 503);
    }
  },
};
