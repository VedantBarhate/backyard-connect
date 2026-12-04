import { MANAGED_TURN_TLS, MANAGED_TURN_UDP, managedTurnSchema, readBoundedJson } from '@backyard-connect/signaling';
import type { TurnIssuer } from '@backyard-connect/signaling/server';
import type { VercelEnvironment } from './shared.js';

const CREDENTIAL_TTL_SECONDS = 1800;

interface ProviderTurnServer {
  urls: unknown[];
  username?: unknown;
  credential?: unknown;
}

function supportedServer(server: unknown): server is ProviderTurnServer {
  return typeof server === 'object' && server !== null && 'urls' in server &&
    Array.isArray(server.urls) && server.urls.includes(MANAGED_TURN_UDP) && server.urls.includes(MANAGED_TURN_TLS);
}

export function deploymentTurnIssuer(env: VercelEnvironment): TurnIssuer | undefined {
  const keyId = env.CLOUDFLARE_TURN_KEY_ID?.trim();
  const keySecret = env.CLOUDFLARE_TURN_KEY_SECRET?.trim();
  if (env.VERCEL_ENV !== 'production' || (!keyId && !keySecret)) return;

  return async () => {
    // Check optional TURN settings at issuance so a partial setup leaves direct WebRTC available.
    if (!keyId || !/^[a-f0-9]{32}$/i.test(keyId) || !keySecret || /\s/.test(keySecret)) {
      throw new Error('Invalid Cloudflare TURN configuration');
    }
    const endpoint = 'https://rtc.live.cloudflare.com/v1/turn/keys/' + keyId + '/credentials/generate-ice-servers';
    const response = await fetch(endpoint, {
      method: 'POST', redirect: 'error', cache: 'no-store',
      headers: { Authorization: 'Bearer ' + keySecret, 'Content-Type': 'application/json' },
      body: JSON.stringify({ ttl: CREDENTIAL_TTL_SECONDS }),
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok || !response.body) throw new Error('Cloudflare TURN unavailable');
    const data = await readBoundedJson(response.body, 16 * 1024);
    const server = typeof data === 'object' && data !== null && 'iceServers' in data &&
      Array.isArray(data.iceServers) ? data.iceServers.find(supportedServer) : undefined;
    if (!server) throw new Error('Cloudflare TURN response missing supported routes');
    return managedTurnSchema.parse({
      iceServers: [{ urls: [MANAGED_TURN_UDP, MANAGED_TURN_TLS], username: server.username, credential: server.credential }],
    });
  };
}
