import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createAdmissionRetryProof, createBackend, createGuestTokenKey, createPassphraseVerifier } from '@backyard-connect/core/server';
import { createMemoryStore } from '@backyard-connect/memory';
import { createJsonCaller } from '@backyard-connect/signaling';
import { PROTOCOL_VERSION } from '@backyard-connect/protocol';
import { decodeSmartRoomCode, encodeSmartRoomCode } from '@backyard-connect/federation';
import { createFederationHandlers } from '@backyard-connect/federation/server';

const originA = 'https://alice.example.com';
const originB = 'https://bob.example.com';
const partner = 'https://partner.example.com';
const passwordA = 'Alice fixture passphrase';
const passwordB = 'Bob fixture passphrase';
const compatibility = { protocolVersion: PROTOCOL_VERSION, appId: 'demo', appVersion: '1.0.0' };
const storedCode = {
  v: 1 as const, origin: originA, roomId: 'bbc4fec6-156c-46e6-8b29-ef66f370d840',
  invite: 'bi1_' + 'a'.repeat(43), compatibility,
};
const newProof = createAdmissionRetryProof;

describe('Smart Room Codes', () => {
  it('round-trips the versioned invitation without a directory', () => {
    const code = encodeSmartRoomCode(storedCode);
    expect(code).toMatch(/^BYC1\.[A-Za-z0-9_-]+$/);
    expect(decodeSmartRoomCode(code)).toEqual(storedCode);
    const local = { ...storedCode, origin: 'http://127.0.0.1:4181' };
    const devCode = encodeSmartRoomCode(local, true);
    expect(() => decodeSmartRoomCode(devCode)).toThrow('Invalid Smart Room Code');
    expect(decodeSmartRoomCode(devCode, true)).toEqual(local);
  });

  it('bounds untrusted remote JSON responses before accepting a body', async () => {
    vi.stubGlobal('fetch', async () => Response.json({ value: 'a'.repeat(520_000) + 'b'.repeat(20_000) }));
    try {
      const call = createJsonCaller(new URL('/api/federation/peer', originA), { credentials: 'omit' });
      await expect(call({ action: 'sync' })).rejects.toMatchObject({ code: 'invalid-response', status: 502 });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('rejects malformed, oversized, unsupported, and unsafe discovery input', () => {
    const inject = (data: unknown) => 'BYC1.' + Buffer.from(JSON.stringify(data)).toString('base64url');
    for (const code of ['BYC1.=', 'BYC2.abc', 'x'.repeat(2049), inject({ ...storedCode, v: 2 }),
      inject({ ...storedCode, compatibility: undefined }), inject({ ...storedCode, extra: true }),
    ]) expect(() => decodeSmartRoomCode(code)).toThrow('Invalid Smart Room Code');
    for (const origin of ['http://alice.example.com', 'https://alice.example.com/', 'https://alice.example.com/a',
      'https://alice.example.com?param', 'https://alice.example.com#fragment', 'https://me@alice.example.com',
      'https://127.0.0.1', 'https://[::1]', 'https://printer.local', 'https://alice.example.com:444',
    ]) expect(() => decodeSmartRoomCode(inject({ ...storedCode, origin }), true)).toThrow('Invalid Smart Room Code');
  });
});

let now = Date.now();
const storeA = createMemoryStore(() => now);
const storeB = createMemoryStore(() => now);
let a: ReturnType<typeof createFederationHandlers>;
let b: ReturnType<typeof createFederationHandlers>;
let upgradedA: ReturnType<typeof createFederationHandlers>;
let inviteOnlyA: ReturnType<typeof createFederationHandlers>;
let cookieA: string;
let cookieB: string;

function jsonRequest(target: string, requester: string, input: unknown, headers: Record<string, string> = {}) {
  return new Request(target, {
    method: 'POST', headers: { Origin: requester, 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(input),
  });
}
function localA(body: unknown, cookie = cookieA) {
  return a.local(jsonRequest(originA + '/api/federation', originA, body, { Cookie: cookie }));
}
function remoteA(body: unknown, headers: Record<string, string> = {}, requester = originB, handler = a) {
  return handler.remote(jsonRequest(originA + '/api/federation/peer', requester, body, headers));
}

beforeAll(async () => {
  const [verifierA, verifierB] = await Promise.all([createPassphraseVerifier(passwordA), createPassphraseVerifier(passwordB)]);
  const backendA = createBackend({
    store: storeA, ownerPassphraseVerifier: verifierA, guestTokenKey: createGuestTokenKey(), now: () => now,
    policy: { invitationMs: 5000 },
  });
  const backendB = createBackend({
    store: storeB, ownerPassphraseVerifier: verifierB, guestTokenKey: createGuestTokenKey(), now: () => now,
  });
  const options = {
    appId: compatibility.appId, appVersion: compatibility.appVersion, now: () => now, rateLimitSubject: () => 'tests',
  };
  const baseA = { ...options, backend: backendA, store: storeA, origin: originA };
  const allowedRemoteOrigins = [originB, partner];
  a = createFederationHandlers({ ...baseA, allowedRemoteOrigins, httpsRelay: true });
  upgradedA = createFederationHandlers({ ...baseA, allowedRemoteOrigins, appVersion: '2.0.0' });
  inviteOnlyA = createFederationHandlers(baseA);
  b = createFederationHandlers({ ...options, backend: backendB, store: storeB, origin: originB, allowedRemoteOrigins: [originA] });
  const [loginA, loginB] = await Promise.all([
    localA({ action: 'login', passphrase: passwordA }, ''),
    b.local(jsonRequest(originB + '/api/federation', originB, { action: 'login', passphrase: passwordB })),
  ]);
  if (!loginA.ok || !loginB.ok) throw new Error('Could not establish both fixture owner sessions');
  cookieA = loginA.headers.get('Set-Cookie')?.split(';')[0] ?? '';
  cookieB = loginB.headers.get('Set-Cookie')?.split(';')[0] ?? '';
}, 15_000);

afterAll(() => { storeA.dispose(); storeB.dispose(); });

async function createInvite() {
  const response = await localA({ action: 'create' });
  expect(response.status).toBe(201);
  const { invitation } = await response.json();
  return decodeSmartRoomCode(invitation.code);
}
function joinBody(invite: Awaited<ReturnType<typeof createInvite>>, proof = newProof()) {
  return { action: 'join', roomId: invite.roomId, invite: invite.invite, proof, compatibility: invite.compatibility };
}

describe('Federation HTTP boundary', () => {
  it('authorizes relay traffic, deduplicates retries, bounds pending data, and isolates generations', async () => {
    const invite = await createInvite();
    const { roomId } = invite;
    const { generation, token } = await (await remoteA(joinBody(invite))).json();
    const headers = { Authorization: 'Bearer ' + token };
    const sync = { action: 'sync', roomId, generation, cursor: 0 };
    const batch = ['AWE=', 'AWI=', 'AWM=', 'AWQ='];
    const initial = { ...sync, relay: { firstSequence: 1, cursor: 0, frames: batch } };
    expect((await remoteA(initial)).status).toBe(401);
    expect((await remoteA(initial, headers, partner)).status).toBe(401);
    expect((await remoteA({ ...initial, relay: { ...initial.relay, frames: [...batch, 'AWE='] } }, headers)).status).toBe(400);
    const oversized = Buffer.alloc(16 * 1024 + 2).toString('base64');
    expect((await remoteA({ ...initial, relay: { ...initial.relay, frames: [oversized] } }, headers)).status).toBe(400);
    expect((await remoteA({ ...initial, relay: { ...initial.relay, firstSequence: 2 } }, headers)).status).toBe(409);
    expect((await remoteA(initial, headers, originB, inviteOnlyA)).status).toBe(200);
    expect(await (await localA(sync)).json()).not.toHaveProperty('relayRequested');

    for (const firstSequence of [1, 1, 5, 9]) {
      const response = await remoteA({ ...initial, relay: { ...initial.relay, firstSequence } }, headers);
      expect(response.status).toBe(200);
      expect((await response.json()).relay.accepted).toBe(firstSequence === 1 ? 4 : 8);
    }
    expect(await (await localA(sync)).json()).toMatchObject({ relayRequested: true });
    const ownerPoll = (cursor: number) => localA({ ...sync, relay: { cursor, firstSequence: 1, frames: [] } });
    expect((await ownerPoll(9)).status).toBe(409);
    expect((await (await ownerPoll(0)).json()).relay).toMatchObject({ peerReady: true, firstSequence: 1, frames: batch });
    expect((await (await ownerPoll(4)).json()).relay).toMatchObject({ firstSequence: 5, frames: batch });

    const restarted = await (await localA({ action: 'restart', roomId, generation })).json();
    expect(restarted.generation).toBe(generation + 1);
    const stale = await (await remoteA(initial, headers)).json();
    expect(stale.generation).toBe(restarted.generation);
    expect(stale).not.toHaveProperty('relay');
    const current = { ...initial, generation: restarted.generation };
    expect((await (await remoteA(current, headers)).json()).relay.accepted).toBe(4);

    now += 30_001;
    const expired = await (await localA({ ...current, relay: { cursor: 0, firstSequence: 1, frames: [] } })).json();
    expect(expired.relay).toEqual({ status: 'expired' });
    expect((await remoteA({ action: 'leave', roomId }, headers)).status).toBe(200);
    expect((await remoteA(current, headers)).status).toBe(401);
  });

  it('keeps owner authorization local and limits preflight and actual remote calls to configured origins', async () => {
    expect((await localA({ action: 'authorize' }, cookieB)).status).toBe(401);
    expect((await b.local(jsonRequest(originB, originB, { action: 'authorize' }, { Cookie: cookieB }))).status).toBe(200);
    expect((await a.local(jsonRequest(originA, originB, { action: 'create' }, { Cookie: cookieA }))).status).toBe(403);
    const preflight = (origin: string, headers: string) => a.remote(new Request(originA + '/api/federation/peer', {
      method: 'OPTIONS', headers: {
        Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': headers,
      },
    }));
    const accepted = await preflight(originB, 'authorization,content-type');
    expect(accepted.status).toBe(204);
    expect(accepted.headers.get('Access-Control-Allow-Origin')).toBe(originB);
    expect(accepted.headers.has('Access-Control-Allow-Credentials')).toBe(false);
    expect((await preflight(originB, 'authorization,x-extra')).status).toBe(403);
    expect((await preflight('https://unknown.example.com', 'content-type')).headers.has('Access-Control-Allow-Origin')).toBe(false);
    expect((await remoteA({ action: 'login', passphrase: passwordA })).status).toBe(400);
    expect((await remoteA({ action: 'join' }, {}, 'null')).status).toBe(403);
  });

  it('admits a new HTTPS origin with a valid invite and binds the guest session to that origin', async () => {
    const newcomer = 'https://newcomer.example.com';
    const another = 'https://another.example.net';
    const preflight = (origin: string) => inviteOnlyA.remote(new Request(originA + '/api/federation/peer', {
      method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST' },
    }));
    for (const invalid of ['null', originA, 'http://newcomer.example.com', 'https://127.0.0.1', 'https://printer.local']) {
      const blocked = await preflight(invalid);
      expect(blocked.status).toBe(403);
      expect(blocked.headers.has('Access-Control-Allow-Origin')).toBe(false);
    }
    const accepted = await preflight(newcomer);
    expect(accepted.status).toBe(204);
    expect(accepted.headers.get('Access-Control-Allow-Origin')).toBe(newcomer);
    expect(accepted.headers.has('Access-Control-Allow-Credentials')).toBe(false);
    const invitation = await createInvite();
    const request = joinBody(invitation);
    const remote = (body: unknown, headers = {}, from = newcomer) => remoteA(body, headers, from, inviteOnlyA);
    expect((await remote({ ...request, invite: 'bi1_' + 'b'.repeat(43) })).status).toBe(404);
    expect((await remote({ ...request, compatibility: { ...compatibility, appVersion: '2.0.0' } })).status).toBe(409);

    const joined = await remote(request);
    expect(joined.status).toBe(201);
    const guest = await joined.json();
    const retry = await remote(request);
    expect(retry.status).toBe(200);
    expect((await retry.json()).token).toBe(guest.token);
    expect((await remote(request, {}, another)).status).toBe(404);
    expect((await remote({ ...request, proof: newProof() }, {}, another)).status).toBe(404);
    expect((await remote({ ...request, proof: newProof() })).status).toBe(409);

    const sync = { action: 'sync', roomId: invitation.roomId, generation: guest.generation, cursor: 0 };
    const headers = { Authorization: 'Bearer ' + guest.token };
    expect((await remote(sync, { Cookie: cookieA })).status).toBe(401);
    expect((await remote(sync, headers, another)).status).toBe(401);
    expect((await remote(sync, headers)).status).toBe(200);
    expect((await remote({ action: 'leave', roomId: invitation.roomId }, headers)).status).toBe(200);
    expect((await remote(request)).status).toBe(404);
  });

  it('checks required compatibility against the stored room before reserving, then preserves exact retry', async () => {
    const invitation = await createInvite();
    const request = joinBody(invitation);
    const missing = { ...request, compatibility: { appId: compatibility.appId } };
    expect((await remoteA(missing)).status).toBe(400);
    for (const mismatch of [{ protocolVersion: 2 }, { appId: 'other' }, { appVersion: '2.0.0' }]) {
      const wrong = await remoteA({ ...request, compatibility: { ...compatibility, ...mismatch } });
      expect(wrong.status).toBe(409);
      expect(await wrong.json()).toEqual({ error: 'incompatible' });
    }
    const storedMismatch = await remoteA({ ...request, compatibility: { ...compatibility, appVersion: '2.0.0' } }, {}, originB, upgradedA);
    expect(await storedMismatch.json()).toEqual({ error: 'incompatible' });

    const blocked = await remoteA(request, {}, 'https://unknown.example.com');
    expect(blocked.status).toBe(403);
    const joined = await remoteA(request);
    expect(joined.status).toBe(201);
    const guest = await joined.json();
    const retry = await remoteA(request);
    expect(retry.status).toBe(200);
    expect((await retry.json()).token).toBe(guest.token);
    expect((await remoteA(request, {}, partner)).status).toBe(404);
    expect(await (await remoteA({ ...request, proof: newProof() })).json()).toEqual({ error: 'occupied' });
    expect(await storeB.read('room:' + invitation.roomId)).toBeNull();
  });

  it('rejects expired invitations and enforces room-scoped remote signaling and leave', async () => {
    const old = await createInvite();
    now += 5000;
    expect((await remoteA(joinBody(old))).status).toBe(404);
    const invitation = await createInvite();
    const guest = await (await remoteA(joinBody(invitation))).json();
    const headers = { Authorization: 'Bearer ' + guest.token };
    const other = await createInvite();
    expect((await remoteA({ action: 'sync', roomId: other.roomId, generation: guest.generation, cursor: 0 }, headers)).status).toBe(401);

    const sync = { action: 'sync', roomId: invitation.roomId, generation: guest.generation, cursor: 0 };
    expect((await remoteA(sync, { Cookie: cookieA })).status).toBe(401);
    expect((await remoteA(sync, headers)).status).toBe(200);
    expect((await remoteA(sync, headers, partner)).status).toBe(401);
    expect((await remoteA({ action: 'leave', roomId: invitation.roomId }, headers)).status).toBe(200);
    expect((await remoteA(sync, headers)).status).toBe(401);
    expect((await remoteA(joinBody(invitation))).status).toBe(404);
  });
});
