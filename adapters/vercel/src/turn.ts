import {
  MANAGED_TURN_TLS, MANAGED_TURN_UDP, managedTurnSchema, readBoundedJson, turnixTlsUrl,
} from '@backyard-connect/signaling';
import type { ManagedTurn } from '@backyard-connect/signaling';
import type { TurnIssuer } from '@backyard-connect/signaling/server';
import type { VercelEnvironment } from './shared.js';

const CREDENTIAL_TTL_SECONDS = 1800;
const TURNIX_ENDPOINT = 'https://turnix.io/api/v1/credentials/ice';

type SelectRoutes = (urls: readonly unknown[]) => [string, string] | undefined;

function cloudflareRoutes(urls: readonly unknown[]): [string, string] | undefined {
  if (urls.includes(MANAGED_TURN_UDP) && urls.includes(MANAGED_TURN_TLS)) return [MANAGED_TURN_UDP, MANAGED_TURN_TLS];
}

function turnixRoutes(urls: readonly unknown[]): [string, string] | undefined {
  for (const url of urls) {
    if (typeof url !== 'string') continue;
    const tls = turnixTlsUrl(url);
    if (tls && urls.includes(tls)) return [url, tls];
  }
}

async function requestTurn(
  provider: 'Cloudflare' | 'Turnix', endpoint: string, token: string, selectRoutes: SelectRoutes,
): Promise<ManagedTurn> {
  const response = await fetch(endpoint, {
    method: 'POST', redirect: 'error', cache: 'no-store',
    headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
    body: JSON.stringify({ ttl: CREDENTIAL_TTL_SECONDS }),
    signal: AbortSignal.timeout(5000),
  });
  if (!response.ok || !response.body) throw new Error(provider + ' TURN unavailable');
  const data = await readBoundedJson(response.body, 16 * 1024);
  const servers: unknown[] = typeof data === 'object' && data !== null && 'iceServers' in data &&
    Array.isArray(data.iceServers) ? data.iceServers : [];
  for (const server of servers) {
    if (typeof server !== 'object' || server === null || !('urls' in server) || !Array.isArray(server.urls)) continue;
    const urls = selectRoutes(server.urls);
    if (urls) return managedTurnSchema.parse({ iceServers: [{ ...server, urls }] });
  }
  throw new Error(provider + ' TURN response missing supported routes');
}

export function deploymentTurnIssuer(env: VercelEnvironment): TurnIssuer | undefined {
  if (env.VERCEL_ENV !== 'production') return;
  const turnixToken = env.TURNIX_API_TOKEN?.trim();
  if (turnixToken) {
    return async () => {
      if (!/^[\x21-\x7e]{1,4096}$/.test(turnixToken)) throw new Error('Invalid Turnix API token');
      return requestTurn('Turnix', TURNIX_ENDPOINT, turnixToken, turnixRoutes);
    };
  }

  const keyId = env.CLOUDFLARE_TURN_KEY_ID?.trim();
  const keySecret = env.CLOUDFLARE_TURN_KEY_SECRET?.trim();
  if (!keyId && !keySecret) return;
  return async () => {
    // Check optional TURN settings at issuance so a partial setup leaves direct WebRTC available.
    if (!keyId || !/^[a-f0-9]{32}$/i.test(keyId) || !keySecret || /\s/.test(keySecret)) {
      throw new Error('Invalid Cloudflare TURN configuration');
    }
    const endpoint = 'https://rtc.live.cloudflare.com/v1/turn/keys/' + keyId + '/credentials/generate-ice-servers';
    return requestTurn('Cloudflare', endpoint, keySecret, cloudflareRoutes);
  };
}
