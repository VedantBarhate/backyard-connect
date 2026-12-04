import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createAdmissionRetryProof, createBackend, createGuestTokenKey, createPassphraseVerifier } from '@backyard-connect/core/server';
import { createMemoryStore } from '@backyard-connect/memory';
import { PROTOCOL_VERSION } from '@backyard-connect/protocol';
import { createRoomsHandler } from '@backyard-connect/rooms/server';
import { MANAGED_TURN_TLS, MANAGED_TURN_UDP } from '@backyard-connect/signaling';

const origin = 'https://rooms.example';
const passphrase = 'Rooms integration fixture passphrase';
const guestKey = createGuestTokenKey();
let now = Date.now();
const store = createMemoryStore(() => now);
let handler: ReturnType<typeof createRoomsHandler>;
let cookie: string;

async function request(body: unknown, headers: Record<string, string> = {}) {
  return handler(new Request(origin + '/api/rooms', {
    method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  }));
}

const offer = { version: PROTOCOL_VERSION, exchangeId: 'test-exchange', kind: 'description', role: 'offer', sdp: 'v=0\r\n' };

beforeAll(async () => {
  const backend = createBackend({
    store, ownerPassphraseVerifier: await createPassphraseVerifier(passphrase), guestTokenKey: guestKey,
    now: () => now, policy: { invitationMs: 3000 },
  });
  handler = createRoomsHandler({
    backend, store, origin, now: () => now, rateLimitSubject: () => 'integration-test',
    issueTurn: async () => ({ iceServers: [{ urls: [MANAGED_TURN_UDP, MANAGED_TURN_TLS], username: 'fixture', credential: 'fixture' }] }),
  });
  const fixture = await request({ action: 'login', passphrase });
  if (!fixture.ok) throw new Error('Could not authenticate the Rooms test fixture');
  cookie = fixture.headers.get('Set-Cookie')?.split(';')[0] ?? '';
}, 15_000);

afterAll(() => store.dispose());

async function createRoom() {
  const response = await request({ action: 'create' }, { Cookie: cookie });
  expect(response.status).toBe(201);
  return response.json();
}

async function join(code: string, proof = createAdmissionRetryProof()) {
  return request({ action: 'join', code, proof });
}

describe('Rooms HTTP boundary', () => {
  it('keeps TURN grants on the credentialed route and limits requests for each seat', async () => {
    const room = await createRoom();
    const { roomId } = room.room;
    const { token, generation, turnAvailable } = await (await join(room.invitation.code)).json();
    expect(turnAvailable).toBe(true);
    const body = { action: 'turn', roomId, generation };
    const headers = { Authorization: 'Bearer ' + token };
    expect((await request(body)).status).toBe(401);
    expect((await request(body, { ...headers, Origin: 'https://elsewhere.example' })).status).toBe(403);
    const sync = await request({ action: 'sync', roomId, generation, cursor: 0 }, headers);
    expect(await sync.json()).not.toHaveProperty('iceServers');
    for (let index = 0; index < 4; index++) expect((await request(body, headers)).status).toBe(200);
    expect((await request(body, headers)).status).toBe(429);
    expect((await request(body, { Cookie: cookie })).status).toBe(200);
  });

  it('rejects cross-origin access, missing credentials and oversized or invalid bodies', async () => {
    expect((await request({ action: 'create' }, { Origin: 'https://elsewhere.example' })).status).toBe(403);
    expect((await request({ action: 'create' })).status).toBe(401);
    expect((await request({ action: 'login', passphrase: 'a'.repeat(140_000) })).status).toBe(413);
    expect((await request({ action: 'create', extra: true })).status).toBe(400);
    expect((await request({ action: 'create' }, { 'Content-Type': 'text/plain' })).status).toBe(415);
  });

  it('issues a host-only secure owner cookie and omits the credential from the JSON response', async () => {
    expect((await request({ action: 'login', passphrase: 'incorrect' })).status).toBe(401);
    const response = await request({ action: 'login', passphrase });
    expect(response.status).toBe(200);
    const header = response.headers.get('Set-Cookie') ?? '';
    expect(header).toMatch(/^__Host-backyard-owner=bo1_/);
    for (const flag of ['HttpOnly', 'SameSite=Strict', 'Secure', 'Path=/']) expect(header).toContain(flag);
    expect(header).not.toContain('Domain=');
    expect(await response.json()).toEqual({ expiresAtMs: expect.any(Number) });
    expect(response.headers.get('Cache-Control')).toBe('no-store');
  }, 15_000);

  it('rejects expired and renewed invitations, replays by a different guest, and cross-room credentials', async () => {
    const created = await createRoom();
    await expect(join(created.invitation.code + 'x')).resolves.toMatchObject({ status: 400 });
    now = created.invitation.expiresAtMs;
    expect((await join(created.invitation.code)).status).toBe(404);
    const renewed = await request({ action: 'renew', roomId: created.room.roomId }, { Cookie: cookie });
    const invite = await renewed.json();
    expect((await join(created.invitation.code)).status).toBe(404);
    const proof = createAdmissionRetryProof();
    const result = await join(invite.code, proof);
    expect(result.status).toBe(201);
    const first = await result.json();
    const replay = await join(invite.code, proof);
    expect(replay.status).toBe(200);
    expect((await replay.json()).token).toBe(first.token);
    expect((await join(invite.code)).status).toBe(409);
    const other = await createRoom();
    const forbidden = await request(
      { action: 'sync', roomId: other.room.roomId, generation: 0, cursor: 0 },
      { Authorization: 'Bearer ' + first.token },
    );
    expect(forbidden.status).toBe(401);
  });

  it('bounds signal batches, rejects spoofed roles, deduplicates sends, and isolates restarts and departure', async () => {
    const created = await createRoom();
    const { roomId } = created.room;
    const attached = await (await join(created.invitation.code)).json();
    const ownerHeaders = { Cookie: cookie };
    const guestHeaders = { Authorization: 'Bearer ' + attached.token };
    const publish = (message: unknown, headers: Record<string, string>, generation = attached.generation) =>
      request({ action: 'signal', roomId, generation, message }, headers);
    const sync = (headers: Record<string, string>, cursor = 0, generation = attached.generation) =>
      request({ action: 'sync', roomId, generation, cursor }, headers);
    expect((await publish(offer, guestHeaders)).status).toBe(400);
    expect((await publish(offer, ownerHeaders)).status).toBe(200);
    expect((await publish(offer, ownerHeaders)).status).toBe(200);
    expect(await (await sync(guestHeaders)).json()).toMatchObject({ signals: [offer], nextCursor: 1 });
    expect(await (await sync(ownerHeaders)).json()).toMatchObject({ signals: [], nextCursor: 0 });

    for (let counter = 0; counter < 17; counter++) {
      const message = {
        version: PROTOCOL_VERSION, exchangeId: 'test-exchange', kind: 'candidate',
        candidate: { candidate: 'candidate:' + counter, sdpMid: '0', sdpMLineIndex: 0, usernameFragment: null },
      };
      expect((await publish(message, ownerHeaders)).status).toBe(200);
    }
    const firstPage = await (await sync(guestHeaders)).json();
    expect(firstPage.signals).toHaveLength(16);
    expect(firstPage.nextCursor).toBe(16);
    const secondPage = await (await sync(guestHeaders, firstPage.nextCursor)).json();
    expect(secondPage.signals).toHaveLength(2);
    expect(secondPage.nextCursor).toBe(18);

    const generation = attached.generation;
    const restarted = await Promise.all([
      request({ action: 'restart', roomId, generation }, ownerHeaders),
      request({ action: 'restart', roomId, generation }, guestHeaders),
    ]);
    for (const response of restarted) expect((await response.json()).generation).toBe(generation + 1);
    expect((await publish(offer, ownerHeaders)).status).toBe(409);
    expect(await (await sync(guestHeaders, 18)).json()).toMatchObject({ signals: [], nextCursor: 0 });
    const staleReady = await request({ action: 'ready', roomId, generation, ready: true }, guestHeaders);
    expect((await staleReady.json()).room.guestReady).toBe(false);
    expect((await request({ action: 'leave', roomId }, guestHeaders)).status).toBe(200);
    expect((await sync(guestHeaders)).status).toBe(401);
    expect((await sync(ownerHeaders)).status).toBe(200);
    expect((await join(created.invitation.code)).status).toBe(404);
  });

  it('expires signaling by generation and eventually expires room credentials', async () => {
    const created = await createRoom();
    const { roomId } = created.room;
    const attached = await (await join(created.invitation.code)).json();
    const ownerHeaders = { Cookie: cookie };
    const guestHeaders = { Authorization: 'Bearer ' + attached.token };
    const generation = attached.generation;
    const publish = () => request({ action: 'signal', roomId, generation, message: offer }, ownerHeaders);
    expect((await publish()).status).toBe(200);
    const active = await request({ action: 'sync', roomId, generation, cursor: 0 }, guestHeaders);
    expect(await active.json()).toMatchObject({ signals: [offer], nextCursor: 1, signalingExpired: false });
    now += 120_000;
    expect(await (await publish()).json()).toEqual({ error: 'mailbox-closed' });
    const expired = await request({ action: 'sync', roomId, generation, cursor: 0 }, guestHeaders);
    expect(await expired.json()).toMatchObject({ signals: [], signalingExpired: true });
    const restart = await request({ action: 'restart', roomId, generation }, guestHeaders);
    expect(await restart.json()).toMatchObject({ generation: generation + 1 });
    const fresh = await request({ action: 'sync', roomId, generation, cursor: 1 }, guestHeaders);
    expect(await fresh.json()).toMatchObject({
      generation: generation + 1, signals: [], nextCursor: 0, signalingExpired: false,
    });
    now += 120_000;
    const noOffer = await request({ action: 'sync', roomId, generation: generation + 1, cursor: 0 }, guestHeaders);
    expect(await noOffer.json()).toMatchObject({ signals: [], nextCursor: 0, signalingExpired: true });
    now = created.room.expiresAtMs;
    expect((await request({ action: 'sync', roomId, generation, cursor: 0 }, guestHeaders)).status).toBe(401);
    expect((await request({ action: 'sync', roomId, generation, cursor: 0 }, ownerHeaders)).status).toBe(404);
    expect((await request({ action: 'logout' }, ownerHeaders)).headers.get('Set-Cookie')).toContain('Max-Age=0');
    expect((await request({ action: 'create' }, ownerHeaders)).status).toBe(401);
  });
});
