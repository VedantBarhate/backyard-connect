import { getVercelOidcToken } from '@vercel/oidc';
import { managedTurnSchema, readBoundedJson } from '@backyard-connect/signaling';
import type { TurnIssuer } from '@backyard-connect/signaling/server';
import type { VercelEnvironment } from './shared.js';

export function deploymentTurnIssuer(env: VercelEnvironment): TurnIssuer | undefined {
  if (!env.BACKYARD_TURN_BROKER_URL || env.VERCEL_ENV !== 'production') return;
  const endpoint = new URL(env.BACKYARD_TURN_BROKER_URL);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.search || endpoint.hash ||
      endpoint.pathname !== '/api/turn') {
    throw new Error('Expected an exact HTTPS TURN broker URL ending in /api/turn');
  }
  return async () => {
    const token = await getVercelOidcToken({ audience: endpoint.href });
    const response = await fetch(endpoint, {
      method: 'POST', redirect: 'error', cache: 'no-store',
      headers: { Authorization: 'Bearer ' + token },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok || !response.body) throw new Error('TURN broker unavailable');
    return managedTurnSchema.parse(await readBoundedJson(response.body, 8192));
  };
}
