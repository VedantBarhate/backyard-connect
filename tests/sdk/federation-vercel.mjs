import assert from 'node:assert/strict';
import { createVercelFederationHandlers } from 'backyard-connect/adapters/vercel/federation';
import { decodeSmartRoomCode } from 'backyard-connect/federation';
import { redisRestResponse } from './redis-rest-response.mjs';

function project(name) {
  return {
    env: {
      VERCEL_ENV: 'production',
      VERCEL_PROJECT_PRODUCTION_URL: name + '.example.com',
      VERCEL_URL: name + '-deployment.example.com',
      VERCEL_PROJECT_ID: 'prj_' + name,
      KV_REST_API_URL: 'https://redis-' + name + '.example.com',
      KV_REST_API_TOKEN: 'fixture-redis-token-' + name,
      BACKYARD_OWNER_PASSPHRASE: 'fixture owner passphrase for ' + name,
      BACKYARD_APPLICATION_ID: 'federation-sdk-fixture',
      BACKYARD_APPLICATION_VERSION: '1.0.0',
      TURNIX_API_TOKEN: 'fixture-turnix-' + name,
    },
    origin: 'https://' + name + '.example.com',
    redis: new Map(),
  };
}

const a = project('federation-a');
const b = project('federation-b');
const turnixGrant = { iceServers: [{
  urls: ['turn:us-west.turnix.io:3478?transport=udp', 'turns:us-west.turnix.io:443?transport=tcp'],
  username: 'fixture-turnix-username', credential: 'fixture-turnix-credential',
}] };
let turnixRequests = 0;
const actualFetch = globalThis.fetch;
globalThis.fetch = async (url, options) => {
  if (String(url) === 'https://turnix.io/api/v1/credentials/ice') {
    turnixRequests++;
    assert.equal(options.headers.Authorization, 'Bearer ' + a.env.TURNIX_API_TOKEN);
    assert.deepEqual(JSON.parse(options.body), { ttl: 1800 });
    return globalThis.Response.json(turnixGrant);
  }
  const project = [a, b].find(({ env }) => String(url) === env.KV_REST_API_URL + '/');
  assert.ok(project, 'Unknown Redis resource');
  assert.equal(options.headers.Authorization, 'Bearer ' + project.env.KV_REST_API_TOKEN);
  return redisRestResponse(project.redis, options, /^backyard:v1:federation-[a-f0-9]{32}:/);
};

function post(handler, target, requester, body, headers = {}) {
  return handler(new globalThis.Request(target + '/api/federation', {
    method: 'POST',
    headers: { origin: requester, 'content-type': 'application/json', ...headers },
    body: JSON.stringify(body),
  }));
}

async function login(handlers, deployment) {
  const response = await post(handlers.local, deployment.origin, deployment.origin, {
    action: 'login', passphrase: deployment.env.BACKYARD_OWNER_PASSPHRASE,
  });
  assert.equal(response.status, 200);
  const cookie = response.headers.get('set-cookie')?.split(';')[0];
  assert.match(cookie, /^__Host-backyard-federation-owner=bo1_/);
  return cookie;
}

try {
  const owner = createVercelFederationHandlers(a.env);
  const ownerWorker = createVercelFederationHandlers({ ...a.env });
  const joiner = createVercelFederationHandlers(b.env);
  const wrongOrigin = await post(owner.local, a.origin, 'https://' + a.env.VERCEL_URL, { action: 'create' });
  assert.equal(wrongOrigin.status, 403);
  const [ownerCookie, guestOwnerCookie] = await Promise.all([login(owner, a), login(joiner, b)]);

  const localAuthorization = await post(joiner.local, b.origin, b.origin, { action: 'authorize' }, { cookie: guestOwnerCookie });
  assert.equal(localAuthorization.status, 200);
  const { compatibility } = await localAuthorization.json();
  assert.equal((await post(joiner.local, b.origin, b.origin, { action: 'authorize' }, { cookie: ownerCookie })).status, 401);
  const created = await post(ownerWorker.local, a.origin, a.origin, { action: 'create' }, { cookie: ownerCookie });
  assert.equal(created.status, 201);
  const { invitation } = await created.json();
  const { origin, roomId, invite } = decodeSmartRoomCode(invitation.code);
  assert.equal(origin, a.origin);

  const preflight = await owner.remote(new globalThis.Request(a.origin + '/api/federation/peer', {
    method: 'OPTIONS',
    headers: { origin: b.origin, 'access-control-request-method': 'POST', 'access-control-request-headers': 'content-type, authorization' },
  }));
  assert.equal(preflight.status, 204);
  assert.equal(preflight.headers.get('access-control-allow-origin'), b.origin);
  const join = { action: 'join', roomId, invite, proof: 'br1_' + 'A'.repeat(43), compatibility };
  assert.equal((await post(owner.remote, a.origin, 'https://unlisted.example.com', { ...join, invite: 'bi1_' + 'B'.repeat(43) })).status, 404);
  assert.equal((await post(owner.remote, a.origin, b.origin, {
    ...join, compatibility: { ...compatibility, appVersion: '2.0.0' },
  })).status, 409);
  const admitted = await post(owner.remote, a.origin, b.origin, join);
  assert.equal(admitted.status, 201);
  const retry = await post(ownerWorker.remote, a.origin, b.origin, join);
  assert.equal(retry.status, 200);
  const access = await admitted.json();
  assert.equal((await retry.json()).token, access.token);
  assert.equal(access.turnAvailable, true);

  const turn = { action: 'turn', roomId, generation: access.generation };
  const guest = { authorization: 'Bearer ' + access.token };
  assert.equal((await post(ownerWorker.remote, a.origin, 'https://unlisted.example.com', turn, guest)).status, 401);
  assert.equal(turnixRequests, 0);
  const grant = await post(ownerWorker.remote, a.origin, b.origin, turn, guest);
  assert.equal(grant.status, 200);
  assert.equal(grant.headers.get('access-control-allow-origin'), b.origin);
  assert.equal(grant.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await grant.json(), turnixGrant);
  assert.equal(turnixRequests, 1);
  assert.equal((await post(ownerWorker.remote, a.origin, 'https://unlisted.example.com', join)).status, 404);
  assert.ok([...a.redis.keys()].some((key) => key.endsWith(':room:' + roomId)));
  assert.ok([...b.redis.keys()].every((key) => !key.endsWith(':room:' + roomId)));

  for (const env of [
    { ...a.env, VERCEL_ENV: 'preview' },
    { ...a.env, BACKYARD_FEDERATION_ALLOWED_ORIGINS: '' },
    { ...a.env, BACKYARD_APPLICATION_ID: undefined },
    { ...a.env, BACKYARD_APPLICATION_VERSION: undefined },
  ]) {
    const response = await post(createVercelFederationHandlers(env).local, a.origin, a.origin, { action: 'create' });
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: 'configuration-unavailable' });
  }
} finally {
  globalThis.fetch = actualFetch;
}
