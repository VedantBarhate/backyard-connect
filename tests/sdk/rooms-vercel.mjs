import assert from 'node:assert/strict';
import { createVercelRoomsHandler } from 'backyard-connect/adapters/vercel/rooms';
import { redisRestResponse } from './redis-rest-response.mjs';

const origin = 'https://rooms-sdk.example.com';
const passphrase = 'local SDK owner passphrase';
const env = {
  VERCEL_ENV: 'production',
  VERCEL_PROJECT_PRODUCTION_URL: 'rooms-sdk.example.com',
  VERCEL_PROJECT_ID: 'prj_fixture_rooms',
  KV_REST_API_URL: 'https://redis-rooms.example.com',
  KV_REST_API_TOKEN: 'fixture-standard-token',
  BACKYARD_OWNER_PASSPHRASE: passphrase,
};

const values = new Map();
const fetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  assert.equal(String(url), env.KV_REST_API_URL + '/');
  assert.ok(['Bearer fixture-standard-token', 'Bearer rotated-fixture-token'].includes(options.headers.Authorization));
  return redisRestResponse(values, options, /^backyard:v1:rooms-[a-f0-9]{32}:/);
};

function post(handler, body, { requestingOrigin = origin, headers = {} } = {}) {
  return handler(new globalThis.Request(origin + '/api/rooms', {
    method: 'POST',
    headers: { origin: requestingOrigin, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  }));
}

try {
  const workerOne = createVercelRoomsHandler(env, { httpsRelay: true });
  const workerTwo = createVercelRoomsHandler({ ...env }, { httpsRelay: true });
  const fromOtherOrigin = await post(workerOne, { action: 'create' }, {
    requestingOrigin: 'https://other.example.com', headers: { 'x-forwarded-host': 'other.example.com' },
  });
  assert.equal(fromOtherOrigin.status, 403);
  assert.equal(values.size, 0);

  const login = await post(workerOne, { action: 'login', passphrase });
  assert.equal(login.status, 200);
  const cookie = login.headers.get('set-cookie')?.split(';')[0];
  assert.match(cookie, /^__Host-backyard-owner=bo1_/);
  const created = await post(workerTwo, { action: 'create' }, { headers: { cookie } });
  assert.equal(created.status, 201);
  const { invitation } = await created.json();

  const proof = 'br1_' + 'A'.repeat(43);
  const join = { action: 'join', code: invitation.code, proof };
  const firstJoin = await post(workerOne, join);
  assert.equal(firstJoin.status, 201);
  const retry = await post(workerTwo, join);
  assert.equal(retry.status, 200);
  const admitted = await firstJoin.json();
  assert.equal((await retry.json()).token, admitted.token);

  const sync = { action: 'sync', roomId: admitted.room.roomId, generation: admitted.generation, cursor: 0 };
  const sent = await post(workerOne, { ...sync, relay: { cursor: 0, firstSequence: 1, frames: ['AWg='] } },
    { headers: { authorization: 'Bearer ' + admitted.token } });
  assert.equal((await sent.json()).relay.accepted, 1);
  const received = await post(workerTwo, { ...sync, relay: { cursor: 0, firstSequence: 1, frames: [] } }, { headers: { cookie } });
  assert.deepEqual((await received.json()).relay.frames, ['AWg=']);

  const changedPassphrase = createVercelRoomsHandler({ ...env, BACKYARD_OWNER_PASSPHRASE: 'a new Rooms passphrase' });
  assert.equal((await post(changedPassphrase, { action: 'create' }, { headers: { cookie } })).status, 401);
  const sameGuest = await post(changedPassphrase, join);
  assert.equal(sameGuest.status, 200);
  const rotatedToken = createVercelRoomsHandler({ ...env, KV_REST_API_TOKEN: 'rotated-fixture-token' });
  assert.equal((await post(rotatedToken, { action: 'create' }, { headers: { cookie } })).status, 401);
  assert.equal((await post(rotatedToken, join)).status, 404);

  for (const config of [
    { ...env, VERCEL_ENV: 'preview' },
    { ...env, BACKYARD_OWNER_PASSPHRASE: 'short1' },
    { ...env, KV_REST_API_TOKEN: undefined },
    { ...env, UPSTASH_REDIS_REST_URL: env.KV_REST_API_URL },
    { ...env, BACKYARD_OWNER_VERIFIER: 'incomplete-explicit-configuration' },
  ]) {
    const response = await post(createVercelRoomsHandler(config), { action: 'create' });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'configuration-unavailable' });
  }
  const custom = createVercelRoomsHandler({ ...env, BACKYARD_ROOMS_ORIGIN: 'https://custom.example.com' });
  assert.equal((await post(custom, { action: 'create' })).status, 403);
  assert.equal((await post(custom, { action: 'create' }, { requestingOrigin: 'https://custom.example.com' })).status, 401);
} finally {
  globalThis.fetch = fetch;
}
