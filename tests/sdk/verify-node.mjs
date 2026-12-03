import assert from 'node:assert/strict';
import process from 'node:process';
import { BackendError, createGuestTokenKey, createPassphraseVerifier } from 'backyard-connect/core/server';
import { createRedisStore } from 'backyard-connect/adapters/redis';

const mode = process.argv[2];
if (mode !== 'core') await import('./' + mode + '-vercel.mjs');
assert.throws(() => createRedisStore({ namespace: 'bad/namespace', command: async () => null }), BackendError);
await assert.rejects(import('backyard-connect/internal/core/index.js'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' });
await assert.rejects(import('backyard-connect'), { code: 'ERR_PACKAGE_PATH_NOT_EXPORTED' });

if (mode !== 'core') {
  const environmentKeys = [
    'BACKYARD_ROOMS_ORIGIN', 'BACKYARD_FEDERATION_ORIGIN', 'BACKYARD_FEDERATION_ALLOWED_ORIGINS',
    'BACKYARD_APPLICATION_ID', 'BACKYARD_APPLICATION_VERSION', 'UPSTASH_REDIS_REST_URL',
    'UPSTASH_REDIS_REST_TOKEN', 'BACKYARD_REDIS_NAMESPACE', 'BACKYARD_OWNER_VERIFIER', 'BACKYARD_GUEST_TOKEN_KEY',
    'BACKYARD_OWNER_PASSPHRASE', 'KV_REST_API_URL', 'KV_REST_API_TOKEN',
    'VERCEL_ENV', 'VERCEL_PROJECT_PRODUCTION_URL', 'VERCEL_PROJECT_ID',
  ];
  for (const key of environmentKeys) delete process.env[key];
  const origin = 'https://local.example.com';
  const path = mode === 'rooms' ? '/api/rooms' : '/api/federation';
  const request = () => new globalThis.Request(origin + path);
  const unconfigured = mode === 'rooms'
    ? (await import('backyard-connect/adapters/vercel/rooms')).createVercelRoomsHandler({})
    : (await import('backyard-connect/adapters/vercel/federation')).createVercelFederationHandlers({}).local;
  const missing = await unconfigured(request());
  assert.equal(missing.status, 503);
  assert.equal(missing.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await missing.json(), { error: 'configuration-unavailable' });
  Object.assign(process.env, {
    BACKYARD_ROOMS_ORIGIN: origin,
    BACKYARD_FEDERATION_ORIGIN: origin,
    BACKYARD_FEDERATION_ALLOWED_ORIGINS: 'https://remote.example.com',
    BACKYARD_APPLICATION_ID: 'sdk-fixture',
    BACKYARD_APPLICATION_VERSION: '1.0.0',
    UPSTASH_REDIS_REST_URL: 'https://redis.example',
    UPSTASH_REDIS_REST_TOKEN: 'test-token',
    BACKYARD_REDIS_NAMESPACE: 'sdk-vercel-test',
    BACKYARD_OWNER_VERIFIER: await createPassphraseVerifier('fixture passphrase, never deployed'),
    BACKYARD_GUEST_TOKEN_KEY: createGuestTokenKey(),
  });
  let commands = 0;
  globalThis.fetch = async (url, options) => {
    commands++;
    assert.equal(String(url), 'https://redis.example/');
    assert.equal(options.headers.Authorization, 'Bearer test-token');
    const body = JSON.parse(options.body);
    assert.equal(body[0], 'EVAL');
    assert.match(body[3], /^backyard:v1:sdk-vercel-test:/);
    return globalThis.Response.json({ result: body.length === 4 ? null : 1 });
  };
  const local = (await import('.' + path + '.mjs')).default.fetch;
  assert.equal((await local(request())).status, 405);
  if (mode === 'federation') {
    const remote = (await import('./api/federation/peer.mjs')).default.fetch;
    const preflight = async (originHeader) => remote(new globalThis.Request(origin + path + '/peer', {
      method: 'OPTIONS', headers: { origin: originHeader, 'access-control-request-method': 'POST', 'access-control-request-headers': 'authorization, content-type' },
    }));
    const allowed = await preflight('https://remote.example.com');
    assert.equal(allowed.status, 204);
    assert.equal(allowed.headers.get('access-control-allow-origin'), 'https://remote.example.com');
    assert.equal((await preflight('https://other.example.com')).status, 403);
  }
  assert.equal(commands, 0);
  const anonymous = await local(new globalThis.Request(origin + path, {
    method: 'POST', headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'create' }),
  }));
  assert.equal(anonymous.status, 401);
  assert.equal(commands, 0);
  const logout = await local(new globalThis.Request(origin + path, {
    method: 'POST', headers: { origin, 'content-type': 'application/json' },
    body: JSON.stringify({ action: 'logout' }),
  }));
  assert.equal(logout.status, 200);
  const login = await local(new globalThis.Request(origin + path, {
    method: 'POST',
    headers: { origin, 'content-type': 'application/json', 'x-vercel-forwarded-for': '192.0.2.10' },
    body: JSON.stringify({ action: 'login', passphrase: 'fixture passphrase, never deployed' }),
  }));
  assert.equal(login.status, 200);
  assert.match(login.headers.get('set-cookie'), /^__Host-backyard-(?:federation-)?owner=.*; Secure$/);
  assert.ok(commands > 0);
}
