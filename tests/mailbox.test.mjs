import { createServer } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createMailbox } from '../docs/feasibility/vercel-probe/api/mailbox.mjs';

const origin = 'https://client.example';
const token = 'fixture_token_for_local_test_only';
let value;
let url;

const server = createServer(createMailbox({
  allowedOrigin: origin,
  token,
  publish: async (sample, ttl) => {
    expect(ttl).toBe(30);
    if (value !== undefined) return false;
    value = sample;
    return true;
  },
  read: async () => value,
}));

beforeAll(async () => {
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  url = 'http://127.0.0.1:' + server.address().port;
});

afterAll(async () => {
  await new Promise((resolve, reject) => {
    server.close((error) => error ? reject(error) : resolve());
  });
});

function request(method, requestOrigin = origin, authorization = 'Bearer ' + token) {
  return globalThis.fetch(url, {
    method,
    headers: { Origin: requestOrigin, Authorization: authorization },
  });
}

describe('mailbox HTTP fixture', () => {
  it('allows preflight for the configured origin', async () => {
    const response = await globalThis.fetch(url, {
      method: 'OPTIONS',
      headers: {
        Origin: origin,
        'Access-Control-Request-Method': 'POST',
        'Access-Control-Request-Headers': 'authorization',
      },
    });
    expect(response.status).toBe(204);
    expect(response.headers.get('access-control-allow-origin')).toBe(origin);
    expect(response.headers.get('access-control-allow-headers')).toBe('Authorization');
    expect(response.headers.get('vary')).toBe('Origin');
  });

  it('rejects an unconfigured origin without a CORS grant and rejects invalid credentials', async () => {
    const denied = await request('OPTIONS', 'https://other.example');
    expect(denied.status).toBe(403);
    expect(denied.headers.get('access-control-allow-origin')).toBeNull();
    expect((await request('POST', origin, 'Bearer invalid')).status).toBe(401);
  });

  it('publishes once and returns the sample only while the fixture has it', async () => {
    expect((await request('GET')).status).toBe(404);
    const responses = await Promise.all([request('POST'), request('POST')]);
    expect(responses.map(({ status }) => status).sort()).toEqual([201, 409]);
    const response = await request('GET');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.text()).toBe('backyard-stage-1');
    value = undefined;
    expect((await request('GET')).status).toBe(404);
  });
});
