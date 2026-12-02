import { createHash, timingSafeEqual } from 'node:crypto';
import process from 'node:process';

const ttlSeconds = 30;
const sample = 'backyard-stage-1';

export function createMailbox({ allowedOrigin, token, publish, read }) {
  if (!allowedOrigin || !/^[A-Za-z0-9_-]{32,}$/.test(token ?? '')) {
    throw new Error('Configure the client origin and a random probe token');
  }

  return async (request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    response.setHeader('Vary', 'Origin');
    if (request.headers.origin !== allowedOrigin) {
      response.writeHead(403).end();
      return;
    }

    response.setHeader('Access-Control-Allow-Origin', allowedOrigin);
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'Authorization');
    if (request.method === 'OPTIONS') {
      response.writeHead(204).end();
      return;
    }
    if (request.method !== 'GET' && request.method !== 'POST') {
      response.setHeader('Allow', 'GET, POST, OPTIONS');
      response.writeHead(405).end();
      return;
    }

    if (!matchesToken(request.headers.authorization, token)) {
      response.writeHead(401).end();
      return;
    }
    try {
      if (request.method === 'POST') {
        const written = await publish(sample, ttlSeconds);
        response.writeHead(written ? 201 : 409).end();
        return;
      }
      const value = await read();
      if (value !== sample) {
        response.writeHead(404).end();
        return;
      }
      response.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' }).end(value);
    } catch {
      response.writeHead(502).end();
    }
  };
}

function matchesToken(header, token) {
  if (typeof header !== 'string' || header.length !== token.length + 7) return false;
  const digest = (value) => createHash('sha256').update(value).digest();
  return timingSafeEqual(digest(header), digest('Bearer ' + token));
}

export default function mailbox(request, response) {
  const {
    PROBE_ORIGIN: allowedOrigin,
    PROBE_TOKEN: token,
    UPSTASH_REDIS_REST_URL: url,
    UPSTASH_REDIS_REST_TOKEN: redisToken,
  } = process.env;
  if (!url || !redisToken || !allowedOrigin || !token || !/^[A-Za-z0-9_-]{32,}$/.test(token)) {
    response.writeHead(503, { 'Cache-Control': 'no-store' }).end();
    return;
  }
  const key = 'backyard:stage1:' + createHash('sha256').update(token).digest('hex');
  const command = async (args) => {
    const result = await globalThis.fetch(url, {
      method: 'POST',
      headers: { Authorization: 'Bearer ' + redisToken, 'Content-Type': 'application/json' },
      body: JSON.stringify(args),
      redirect: 'error',
      signal: globalThis.AbortSignal.timeout(4000),
    });
    if (!result.ok) throw new Error('Redis request failed');
    const reply = await result.json();
    if (reply.error || !Object.hasOwn(reply, 'result')) throw new Error('Redis command failed');
    return reply.result;
  };
  return createMailbox({
    allowedOrigin,
    token,
    publish: async (value, ttl) => (await command(['SET', key, value, 'NX', 'EX', ttl])) === 'OK',
    read: () => command(['GET', key]),
  })(request, response);
}
