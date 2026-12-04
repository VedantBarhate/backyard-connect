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
const turnKeyId = 'a'.repeat(32);
const turnKeySecret = 'fixture-secret-on-room-host';
const turnUrls = ['turn:turn.cloudflare.com:3478?transport=udp', 'turns:turn.cloudflare.com:443?transport=tcp'];
const turnGrant = { iceServers: [{ urls: turnUrls, username: 'fixture-temporary-user', credential: 'fixture-temporary-password' }] };
const turnixToken = 'fixture-turnix-rooms-token';
const turnixGrant = { iceServers: [{
  urls: ['turn:us-west.turnix.io:3478?transport=udp', 'turns:us-west.turnix.io:443?transport=tcp'],
  username: 'fixture-turnix-username', credential: 'fixture-turnix-credential',
}] };
let turnixRequests = 0;
let turnRequests = 0;
let turnOnline = true;
const fetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (String(url) === 'https://turnix.io/api/v1/credentials/ice') {
    turnixRequests++;
    assert.equal(options.headers.Authorization, 'Bearer ' + turnixToken);
    assert.deepEqual(JSON.parse(options.body), { ttl: 1800 });
    return globalThis.Response.json(turnixGrant);
  }
  if (String(url).startsWith('https://rtc.live.cloudflare.com/')) {
    turnRequests++;
    assert.equal(String(url), 'https://rtc.live.cloudflare.com/v1/turn/keys/' + turnKeyId + '/credentials/generate-ice-servers');
    assert.equal(options.headers.Authorization, 'Bearer ' + turnKeySecret);
    assert.equal(options.redirect, 'error');
    assert.deepEqual(JSON.parse(options.body), { ttl: 1800 });
    return turnOnline ? globalThis.Response.json(turnGrant) :
      globalThis.Response.json({ detail: 'private provider error' }, { status: 401 });
  }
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
  const workerOne = createVercelRoomsHandler(env);
  const workerTwo = createVercelRoomsHandler({ ...env });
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
  const access = await firstJoin.json();
  assert.equal((await retry.json()).token, access.token);
  assert.equal(access.turnAvailable, undefined);
  const { room, generation, token } = access;
  const sync = { action: 'sync', roomId: room.roomId, generation, cursor: 0 };
  const turn = { action: 'turn', roomId: room.roomId, generation };
  const guestHeaders = { authorization: 'Bearer ' + token };
  const managed = createVercelRoomsHandler({
    ...env, CLOUDFLARE_TURN_KEY_ID: turnKeyId, CLOUDFLARE_TURN_KEY_SECRET: turnKeySecret,
  });
  assert.equal((await post(workerOne, turn, { headers: guestHeaders })).status, 503);
  assert.equal((await post(managed, turn)).status, 401);
  assert.equal(turnRequests, 0);
  const managedSync = await post(managed, sync, { headers: guestHeaders });
  assert.equal((await managedSync.json()).turnAvailable, true);
  const issued = await post(managed, turn, { headers: guestHeaders });
  assert.equal(issued.status, 200);
  assert.equal(issued.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await issued.json(), turnGrant);
  turnOnline = false;
  const unavailable = await post(managed, turn, { headers: guestHeaders });
  assert.equal(unavailable.status, 503);
  assert.deepEqual(await unavailable.json(), { error: 'turn-unavailable' });
  assert.equal(turnRequests, 2);

  const turnix = createVercelRoomsHandler({ ...env, TURNIX_API_TOKEN: turnixToken });
  assert.equal((await post(turnix, turn)).status, 401);
  const turnixSync = await post(turnix, sync, { headers: guestHeaders });
  assert.equal((await turnixSync.json()).turnAvailable, true);
  assert.equal(turnixRequests, 0);
  const turnixIssued = await post(turnix, turn, { headers: guestHeaders });
  assert.equal(turnixIssued.status, 200);
  assert.equal(turnixIssued.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await turnixIssued.json(), turnixGrant);
  assert.equal(turnixRequests, 1);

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
