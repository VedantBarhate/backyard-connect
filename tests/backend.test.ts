import { randomUUID } from 'node:crypto';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';
import { createClient } from 'redis';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createMemoryStore } from '@backyard-connect/memory';
import { createRedisRestCommand, createRedisStore } from '@backyard-connect/redis';
import type { RedisCommand } from '@backyard-connect/redis';
import {
  createAdmissionRetryProof, createBackend, createGuestTokenKey, createPassphraseVerifier, createRateLimiter,
} from '@backyard-connect/core/server';
import type { AtomicStore, BackendPolicy, GuestJoinResult } from '@backyard-connect/core/server';

const passphrase = 'stage three fixture passphrase';
let verifier: string;
const guestTokenKey = createGuestTokenKey();

beforeAll(async () => { verifier = await createPassphraseVerifier(passphrase); }, 15_000);

interface StoreFixture {
  first: AtomicStore;
  second: AtomicStore;
  close?: () => void;
}

function backendContract(fixture: () => StoreFixture, physicalExpiryMs = 750): void {
  let stores: StoreFixture;
  let now: number;
  beforeEach(() => {
    stores = fixture();
    now = Date.now() + 1000;
  });
  afterEach(() => stores.close?.());

  function backend(store: AtomicStore = stores.first, policy?: Partial<BackendPolicy>) {
    return createBackend({
      store, now: () => now, ownerPassphraseVerifier: verifier, guestTokenKey, ...(policy ? { policy } : {}),
    });
  }
  function credentials(subject = 'client-a') { return { passphrase, rateLimitSubject: subject }; }
  function admitted(result: GuestJoinResult) {
    if (!('guestToken' in result)) throw new Error('Expected admission, got ' + result.status);
    return result;
  }
  function admission(roomId: string, invitationToken: string, retryProof = createAdmissionRetryProof(), subject = 'guest-a') {
    return { roomId, invitationToken, retryProof, rateLimitSubject: subject };
  }

  it('implements compare-exchange with shared visibility, atomic conflicts, and physical expiry', async () => {
    const key = 'contract';
    const expiry = Date.now() + 15_000;
    const writes = await Promise.all([
      stores.first.compareExchange(key, null, { value: 'first', expiresAtMs: expiry }),
      stores.second.compareExchange(key, null, { value: 'second', expiresAtMs: expiry }),
    ]);
    expect(writes.filter(Boolean)).toHaveLength(1);
    const current = writes[0] ? 'first' : 'second';
    expect(await stores.second.read(key)).toBe(current);
    expect(await stores.first.compareExchange(key, 'stale', null)).toBe(false);
    expect(await stores.second.compareExchange(key, current, {
      value: 'too late', expiresAtMs: expiry, commitBeforeMs: Date.now() - 1000,
    })).toBe(false);
    expect(await stores.first.read(key)).toBe(current);
    const temporaryExpiry = Date.now() + physicalExpiryMs;
    expect(await stores.second.compareExchange(key, current, { value: 'temporary', expiresAtMs: temporaryExpiry })).toBe(true);
    await delay(Math.max(0, temporaryExpiry - Date.now()) + 100);
    expect(await stores.first.read(key)).toBeNull();
    expect(await stores.first.compareExchange(key, 'temporary', { value: 'revived', expiresAtMs: expiry })).toBe(false);
  }, 30_000);

  it('verifies owner credentials, revokes logout, and rejects expired sessions', async () => {
    const first = backend(stores.first, { ownerSessionMs: 4000 });
    const second = backend(stores.second, { ownerSessionMs: 4000 });
    await expect(first.authenticateOwner({ ...credentials(), passphrase: 'incorrect' })).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(first.createRoom('invalid')).rejects.toMatchObject({ code: 'unauthorized' });
    const owner = await first.authenticateOwner(credentials());
    expect(await second.requireOwner(owner.token)).toEqual({ expiresAtMs: owner.expiresAtMs });
    expect(await second.logoutOwner(owner.token)).toBe(true);
    expect(await first.logoutOwner(owner.token)).toBe(false);
    await expect(first.requireOwner(owner.token)).rejects.toMatchObject({ code: 'unauthorized' });
    const another = await first.authenticateOwner(credentials());
    now = another.expiresAtMs;
    await expect(second.requireOwner(another.token)).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(second.createRoom(another.token)).rejects.toMatchObject({ code: 'unauthorized' });
  }, 30_000);

  it('admits exactly one of eight competing attempts and only the exact retry gets its guest credential', async () => {
    const first = backend();
    const second = backend(stores.second);
    const owner = await first.authenticateOwner(credentials());
    const { room, invitation } = await first.createRoom(owner.token);
    const requests = Array.from({ length: 8 }, (_, index) =>
      admission(room.roomId, invitation.token, createAdmissionRetryProof(), 'guest-' + index),
    );
    const results = await Promise.all(requests.map((request, index) => (index % 2 ? first : second).joinRoom(request)));
    expect(results.filter(({ status }) => status === 'reserved')).toHaveLength(1);
    expect(results.filter(({ status }) => status === 'occupied')).toHaveLength(7);
    const winner = results.findIndex(({ status }) => status === 'reserved');
    const request = requests[winner];
    const result = results[winner];
    if (!request || !result) throw new Error('Missing winner');
    const guest = admitted(result);
    const exactRetry = await second.joinRoom(request);
    expect(exactRetry).toEqual({ ...guest, status: 'already-reserved' });
    expect(await second.joinRoom({ ...request, retryProof: createAdmissionRetryProof() })).toEqual({ status: 'occupied' });
    expect(await second.joinRoom({ ...request, invitationToken: 'invalid' })).toEqual({ status: 'invalid-or-expired' });
    const persisted = await stores.first.read('room:' + room.roomId);
    expect(persisted).toBeTruthy();
    for (const raw of [invitation.token, guest.guestToken, request.retryProof, owner.token]) {
      expect(persisted).not.toContain(raw);
    }
  }, 30_000);

  it('recovers the same admission after a committed write whose response was lost', async () => {
    const first = backend();
    const owner = await first.authenticateOwner(credentials());
    const { room, invitation } = await first.createRoom(owner.token);
    let lost = false;
    const interrupted = backend({
      read: (key) => stores.first.read(key),
      async compareExchange(key, expected, next) {
        const committed = await stores.first.compareExchange(key, expected, next);
        if (committed && key.startsWith('room:') && expected !== null && next !== null && !lost) {
          lost = true;
          throw new Error('Simulated lost response');
        }
        return committed;
      },
    });
    const request = admission(room.roomId, invitation.token);
    await expect(interrupted.joinRoom(request)).rejects.toThrow('Simulated lost response');
    const second = backend(stores.second);
    const recovered = admitted(await second.joinRoom(request));
    expect(recovered.status).toBe('already-reserved');
    expect((await second.getRoom(room.roomId, recovered.guestToken)).guestPresent).toBe(true);
    expect(await first.joinRoom(request)).toEqual(recovered);
  }, 30_000);

  it('renews unoccupied invitations and expires old invitations, exact retries, and rooms', async () => {
    const first = backend(stores.first, { roomMs: 60_000, invitationMs: 5000 });
    const second = backend(stores.second, { roomMs: 60_000, invitationMs: 5000 });
    const owner = await first.authenticateOwner(credentials());
    const { room, invitation } = await first.createRoom(owner.token);
    now = invitation.expiresAtMs;
    expect(await second.joinRoom(admission(room.roomId, invitation.token))).toEqual({ status: 'invalid-or-expired' });
    const fresh = await second.renewInvitation(owner.token, room.roomId);
    expect(await first.joinRoom(admission(room.roomId, invitation.token))).toEqual({ status: 'invalid-or-expired' });
    const request = admission(room.roomId, fresh.token);
    const guest = admitted(await first.joinRoom(request));
    await expect(second.renewInvitation(owner.token, room.roomId)).rejects.toMatchObject({ code: 'occupied' });
    now = fresh.expiresAtMs;
    expect(await second.joinRoom(request)).toEqual({ status: 'invalid-or-expired' });
    expect((await second.getRoom(room.roomId, guest.guestToken)).guestPresent).toBe(true);
    now = room.expiresAtMs;
    await expect(first.getRoom(room.roomId, owner.token)).rejects.toMatchObject({ code: 'not-found' });
    await expect(second.getRoom(room.roomId, guest.guestToken)).rejects.toMatchObject({ code: 'unauthorized' });
  }, 30_000);

  it('isolates room credentials and preserves concurrent seat readiness without extending TTL', async () => {
    const first = backend();
    const second = backend(stores.second);
    const owner = await first.authenticateOwner(credentials());
    const { room, invitation } = await first.createRoom(owner.token);
    const other = await first.createRoom(owner.token);
    const guest = admitted(await second.joinRoom(admission(room.roomId, invitation.token)));
    await expect(first.getRoom(room.roomId, invitation.token)).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(second.getRoom(other.room.roomId, guest.guestToken)).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(second.closeRoom(guest.guestToken, room.roomId)).rejects.toMatchObject({ code: 'unauthorized' });
    await expect(first.setReady(room.roomId, owner.token, 'true' as unknown as boolean)).rejects.toMatchObject({ code: 'invalid-input' });
    await expect(second.joinRoom(admission('wrong-id', invitation.token))).rejects.toMatchObject({ code: 'invalid-input' });
    await Promise.all([
      first.setReady(room.roomId, owner.token, true),
      second.setReady(room.roomId, guest.guestToken, true),
    ]);
    expect(await second.getRoom(room.roomId, owner.token)).toEqual({
      ...room, guestPresent: true, ownerReady: true, guestReady: true, allReady: true,
    });
    expect((await second.setReady(room.roomId, guest.guestToken, false)).allReady).toBe(false);
    expect(await first.closeRoom(owner.token, room.roomId)).toBe(true);
    expect(await second.closeRoom(owner.token, room.roomId)).toBe(false);
    await expect(second.getRoom(room.roomId, guest.guestToken)).rejects.toMatchObject({ code: 'unauthorized' });
    expect(await second.joinRoom(admission(room.roomId, invitation.token))).toEqual({ status: 'invalid-or-expired' });
  }, 30_000);

  it('enforces atomic rate windows across callers and applies login and join limits', async () => {
    const policy = { limit: 3, windowMs: 1000 };
    const firstLimit = createRateLimiter(stores.first, () => now);
    const secondLimit = createRateLimiter(stores.second, () => now);
    const results = await Promise.all(Array.from({ length: 10 }, (_, index) =>
      (index % 2 ? firstLimit : secondLimit)('fixture', 'subject', policy),
    ));
    expect(results.filter(({ allowed }) => allowed)).toHaveLength(3);
    expect(results.filter(({ allowed }) => !allowed).every(({ retryAfterMs }) => retryAfterMs === 1000)).toBe(true);
    now += 1000;
    expect(await secondLimit('fixture', 'subject', policy)).toEqual({ allowed: true, remaining: 2, retryAfterMs: 0 });

    const backendPolicy = { ownerRate: { limit: 1, windowMs: 1000 }, guestRate: { limit: 1, windowMs: 1000 } };
    const first = backend(stores.first, backendPolicy);
    const second = backend(stores.second, backendPolicy);
    const owner = await first.authenticateOwner(credentials());
    await expect(second.authenticateOwner(credentials())).rejects.toMatchObject({ code: 'rate-limited', retryAfterMs: 1000 });
    const { room, invitation } = await first.createRoom(owner.token);
    expect(await second.joinRoom(admission(room.roomId, 'invalid'))).toEqual({ status: 'invalid-or-expired' });
    await expect(first.joinRoom(admission(room.roomId, invitation.token))).rejects.toMatchObject({ code: 'rate-limited' });
  }, 30_000);
}

describe('backend storage contract / memory', () => {
  backendContract(() => {
    const store = createMemoryStore();
    return { first: store, second: store, close: () => store.dispose() };
  });
});

const tcpUrl = process.env.BACKYARD_TEST_REDIS_URL;
const restUrl = process.env.BACKYARD_TEST_REDIS_REST_URL;
const restToken = process.env.BACKYARD_TEST_REDIS_REST_TOKEN;

describe.skipIf(!tcpUrl && !restUrl)('backend storage contract / Redis', () => {
  let first: RedisCommand;
  let second: RedisCommand;
  const clients: ReturnType<typeof createClient>[] = [];

  beforeAll(async () => {
    if (tcpUrl) {
      for (let index = 0; index < 2; index++) {
        const client = createClient({ url: tcpUrl, socket: { connectTimeout: 5000, reconnectStrategy: false } });
        clients.push(client);
        client.on('error', () => {});
        await client.connect();
      }
      const [a, b] = clients;
      if (!a || !b) throw new Error('Expected two Redis clients');
      first = (args) => a.sendCommand([...args]);
      second = (args) => b.sendCommand([...args]);
    } else {
      if (!restUrl || !restToken) throw new Error('Both Redis REST test variables are required');
      first = createRedisRestCommand({ url: restUrl, token: restToken });
      second = createRedisRestCommand({ url: restUrl, token: restToken });
    }
  }, 15_000);
  afterAll(() => {
    for (const client of clients) if (client.isOpen) client.destroy();
  });
  backendContract(() => {
    const namespace = 'test-' + randomUUID();
    return {
      first: createRedisStore({ command: first, namespace }),
      second: createRedisStore({ command: second, namespace }),
    };
    // Give hosted REST enough time for the request to reach Redis before its absolute deadline.
  }, tcpUrl ? 750 : 5_000);
});
