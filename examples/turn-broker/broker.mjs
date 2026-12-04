import { BackendError, createRateLimiter } from '@backyard-connect/core/server';
import {
  MANAGED_TURN_UDP, MANAGED_TURN_TLS, managedTurnSchema, readBoundedJson,
} from '@backyard-connect/signaling';
import { errorResponse, HttpFault, json } from '@backyard-connect/signaling/server';

const CREDENTIAL_TTL_SECONDS = 1800;
const MINUTE_MS = 60_000;
const DAY_MS = 86_400_000;

export function createTurnBroker({ projectIds, store, keyId, keySecret, verify, fetchProvider = globalThis.fetch, now = Date.now }) {
  if (!projectIds.length || projectIds.some((id) => !/^prj_[a-zA-Z0-9]+$/.test(id)) ||
      !/^[a-f0-9]{32}$/.test(keyId ?? '') || !keySecret || /[\r\n]/.test(keySecret)) {
    throw new Error('Invalid TURN broker configuration');
  }
  const allowedProjects = new Set(projectIds);
  const limit = createRateLimiter(store, now);
  const endpoint = 'https://rtc.live.cloudflare.com/v1/turn/keys/' + keyId + '/credentials/generate-ice-servers';
  async function throttle(scope, subject, count, windowMs) {
    const verdict = await limit(scope, subject, { limit: count, windowMs });
    if (!verdict.allowed) throw new BackendError('rate-limited', 'TURN issuance limit reached', verdict.retryAfterMs);
  }

  return async (request) => {
    if (request.method !== 'POST') return json({ error: 'method-not-allowed' }, 405, { Allow: 'POST' });
    // Server-to-server only. Requests carry a broker-scoped workload token and no JSON body.
    if (request.headers.has('origin') || request.body) return json({ error: 'invalid-input' }, 400);
    const header = request.headers.get('authorization') ?? '';
    if (header.length > 8192 || !/^Bearer [\w-]+\.[\w-]+\.[\w-]+$/.test(header)) {
      return json({ error: 'unauthorized' }, 401);
    }
    let project;
    try {
      const { payload } = await verify(header.slice(7));
      project = payload.project_id;
      if (payload.environment !== 'production' || !allowedProjects.has(project)) throw new Error('Unauthorized project');
    } catch {
      return json({ error: 'unauthorized' }, 401);
    }

    try {
      await throttle('turn-project-minute', project, 12, MINUTE_MS);
      await throttle('turn-broker-day', 'all-projects', 100, DAY_MS);
      const response = await fetchProvider(endpoint, {
        method: 'POST', redirect: 'error', cache: 'no-store', signal: globalThis.AbortSignal.timeout(3000),
        headers: { Authorization: 'Bearer ' + keySecret, 'Content-Type': 'application/json' },
        body: JSON.stringify({ ttl: CREDENTIAL_TTL_SECONDS }),
      });
      if (!response.ok || !response.body) throw new HttpFault(503, 'turn-unavailable');
      const data = await readBoundedJson(response.body, 16 * 1024);
      const server = Array.isArray(data?.iceServers) && data.iceServers.find((candidate) =>
        Array.isArray(candidate?.urls) && candidate.urls.includes(MANAGED_TURN_UDP) && candidate.urls.includes(MANAGED_TURN_TLS));
      const parsed = managedTurnSchema.safeParse({
        iceServers: [{ urls: [MANAGED_TURN_UDP, MANAGED_TURN_TLS], username: server?.username, credential: server?.credential }],
      });
      if (!parsed.success) throw new HttpFault(503, 'turn-unavailable');
      return json(parsed.data);
    } catch (error) {
      return errorResponse(error);
    }
  };
}
