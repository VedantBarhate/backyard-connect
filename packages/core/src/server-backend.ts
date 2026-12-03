import { applicationCompatibilitySchema, compatibleApplication } from '@backyard-connect/protocol';
import type { ApplicationCompatibility } from '@backyard-connect/protocol';
import { randomUUID } from 'node:crypto';
import type { GuestReservation, ReservationResult, RoomAdmissionStore } from './server.js';
import {
  digest, guestKey, guestToken, hasKind, issue, passphraseVerifier, sameDigest, validatePassphrase,
} from './server-credentials.js';
import { createRateLimiter, validateRatePolicy, validateRateSubject } from './server-rate-limit.js';
import type { RateLimitPolicy } from './server-rate-limit.js';
import { BackendError, integer, records } from './server-storage.js';
import type { AtomicStore } from './server-storage.js';

export interface BackendPolicy {
  ownerSessionMs: number;
  roomMs: number;
  invitationMs: number;
  ownerRate: RateLimitPolicy;
  globalOwnerRate: RateLimitPolicy;
  guestRate: RateLimitPolicy;
  concurrentVerifications: number;
}

export interface BackendOptions {
  store: AtomicStore;
  ownerPassphraseVerifier: string;
  guestTokenKey: string;
  policy?: Partial<BackendPolicy>;
  /** Keep this clock aligned with the store's TTL clock. */
  now?: () => number;
}

export interface OwnerSession { token: string; expiresAtMs: number }
export interface RoomView {
  roomId: string;
  expiresAtMs: number;
  guestPresent: boolean;
  ownerReady: boolean;
  guestReady: boolean;
  allReady: boolean;
}

export interface RoomConnection {
  room: RoomView;
  seat: 'owner' | 'guest';
  generation: number;
  generationStartedAtMs: number | null;
  guestOrigin?: string;
}
export interface Invitation { token: string; expiresAtMs: number }
export interface CreatedRoom { room: RoomView; invitation: Invitation }
export type GuestJoinResult =
  | { status: 'reserved' | 'already-reserved'; roomId: string; guestToken: string; expiresAtMs: number }
  | { status: 'invalid-or-expired' | 'occupied' | 'incompatible' };

export interface Backend extends RoomAdmissionStore {
  authenticateOwner(request: { passphrase: string; rateLimitSubject: string }): Promise<OwnerSession>;
  requireOwner(token: string): Promise<{ expiresAtMs: number }>;
  logoutOwner(token: string): Promise<boolean>;
  createRoom(ownerToken: string, compatibility?: ApplicationCompatibility): Promise<CreatedRoom>;
  renewInvitation(ownerToken: string, roomId: string): Promise<Invitation>;
  joinRoom(request: { roomId: string; invitationToken: string; retryProof: string; rateLimitSubject: string; compatibility?: ApplicationCompatibility; guestOrigin?: string }): Promise<GuestJoinResult>;
  getRoom(roomId: string, credential: string): Promise<RoomView>;
  getRoomConnection(roomId: string, credential: string): Promise<RoomConnection>;
  restartRoomConnection(roomId: string, credential: string, generation: number): Promise<RoomConnection>;
  leaveGuest(roomId: string, guestToken: string): Promise<void>;
  setReady(roomId: string, credential: string, ready: boolean, generation?: number): Promise<RoomView>;
  closeRoom(ownerToken: string, roomId: string): Promise<boolean>;
}

interface Room {
  compatibility?: ApplicationCompatibility;
  inviteDigest: string;
  inviteExpiresAtMs: number;
  ownerReady: boolean;
  generation?: number;
  generationStartedAtMs?: number;
  guest?: {
    reservationId: string;
    retryProofDigest: string;
    tokenDigest: string;
    keyFingerprint: string;
    origin?: string;
    ready: boolean;
  };
}

const DEFAULTS: BackendPolicy = {
  ownerSessionMs: 12 * 60 * 60 * 1000,
  roomMs: 30 * 60 * 1000,
  invitationMs: 5 * 60 * 1000,
  ownerRate: { limit: 5, windowMs: 60_000 },
  globalOwnerRate: { limit: 30, windowMs: 60_000 },
  guestRate: { limit: 20, windowMs: 60_000 },
  concurrentVerifications: 2,
};
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const DIGEST = /^[0-9a-f]{64}$/;

function roomKey(roomId: string): string {
  if (typeof roomId !== 'string' || roomId.length !== 36 || !ID.test(roomId)) throw new BackendError('invalid-input', 'Invalid room ID');
  return 'room:' + roomId;
}

function policyFrom(input?: Partial<BackendPolicy>): BackendPolicy {
  const policy = {
    ...DEFAULTS,
    ...input,
    ownerRate: { ...DEFAULTS.ownerRate, ...input?.ownerRate },
    globalOwnerRate: { ...DEFAULTS.globalOwnerRate, ...input?.globalOwnerRate },
    guestRate: { ...DEFAULTS.guestRate, ...input?.guestRate },
  };
  integer(policy.ownerSessionMs, 1, 30 * 86_400_000, 'Owner session duration');
  integer(policy.roomMs, 1, 86_400_000, 'Room duration');
  integer(policy.invitationMs, 1, 86_400_000, 'Invitation duration');
  integer(policy.concurrentVerifications, 1, 8, 'Concurrent passphrase verifications');
  validateRatePolicy(policy.ownerRate);
  validateRatePolicy(policy.globalOwnerRate);
  validateRatePolicy(policy.guestRate);
  return policy;
}

function view(roomId: string, room: Room, expiresAtMs: number): RoomView {
  const guestReady = room.guest?.ready ?? false;
  return {
    roomId, expiresAtMs, guestReady, guestPresent: Boolean(room.guest),
    ownerReady: room.ownerReady, allReady: room.ownerReady && guestReady,
  };
}

export function createBackend(options: BackendOptions): Backend {
  const now = options.now ?? Date.now;
  const storage = records(options.store, now);
  const rate = createRateLimiter(options.store, now);
  const policy = policyFrom(options.policy);
  const verifyOwnerPassphrase = passphraseVerifier(options.ownerPassphraseVerifier);
  const ownerFingerprint = digest(options.ownerPassphraseVerifier);
  const key = guestKey(options.guestTokenKey);
  const keyFingerprint = digest(options.guestTokenKey);
  let inFlight = 0;

  async function throttle(scope: string, subject: string, limits: RateLimitPolicy): Promise<void> {
    const decision = await rate(scope, subject, limits);
    if (!decision.allowed) throw new BackendError('rate-limited', 'Too many attempts', decision.retryAfterMs);
  }

  async function requireOwner(token: string): Promise<{ expiresAtMs: number }> {
    if (hasKind(token, 'owner')) {
      const session = await storage.read<string>('owner:' + digest(token));
      if (session?.value === ownerFingerprint) return { expiresAtMs: session.expiresAtMs };
    }
    throw new BackendError('unauthorized', 'Valid owner session required');
  }

  async function authorizeRoom(credential: string): Promise<'owner' | 'guest'> {
    if (hasKind(credential, 'guest')) return 'guest';
    await requireOwner(credential);
    return 'owner';
  }

  function checkRoom(room: Room | undefined, seat: 'owner' | 'guest', credential: string): asserts room is Room {
    if (seat === 'guest' &&
        (!room?.guest || room.guest.keyFingerprint !== keyFingerprint ||
          !sameDigest(room.guest.tokenDigest, digest(credential)))) {
      throw new BackendError('unauthorized', 'Valid room session required');
    }
    if (!room) throw new BackendError('not-found', 'Room is closed or expired');
  }

  function newInvitation(expiresAtMs: number, at: number): Invitation {
    return { token: issue('invite'), expiresAtMs: Math.min(expiresAtMs, at + policy.invitationMs) };
  }

  async function reserveGuest(request: GuestReservation): Promise<ReservationResult> {
    const { roomId, invitationDigest, retryProofDigest, compatibility, guestOrigin } = request;
    const recordKey = roomKey(roomId);
    if (typeof invitationDigest !== 'string' || invitationDigest.length !== 64 || !DIGEST.test(invitationDigest) ||
        typeof retryProofDigest !== 'string' || retryProofDigest.length !== 64 || !DIGEST.test(retryProofDigest)) {
      throw new BackendError('invalid-input', 'Invalid invitation or retry digest');
    }
    return storage.update<Room, ReservationResult>(recordKey, (entry, at) => {
      const room = entry?.value;
      if (!entry || !room || room.inviteExpiresAtMs <= at || !sameDigest(room.inviteDigest, invitationDigest)) {
        return { result: { status: 'invalid-or-expired' } };
      }
      const expected = room.compatibility;
      if (expected ? !compatibility || !compatibleApplication(expected, compatibility) : compatibility !== undefined) {
        return { result: { status: 'incompatible' } };
      }
      const guest = room.guest;
      if (guest) {
        if (guest.keyFingerprint !== keyFingerprint || guest.origin !== guestOrigin) return { result: { status: 'invalid-or-expired' } };
        return { result: sameDigest(guest.retryProofDigest, retryProofDigest)
          ? { status: 'already-reserved', reservationId: guest.reservationId, expiresAtMs: entry.expiresAtMs }
          : { status: 'occupied' } };
      }
      const reservationId = randomUUID();
      const tokenDigest = digest(guestToken(key, roomId, reservationId, invitationDigest, retryProofDigest));
      return {
        result: { status: 'reserved', reservationId, expiresAtMs: entry.expiresAtMs },
        next: { value: {
          ...room,
          generation: (room.generation ?? 0) + 1,
          generationStartedAtMs: at,
          guest: {
            reservationId, tokenDigest, retryProofDigest, keyFingerprint, ready: false,
            ...(guestOrigin === undefined ? {} : { origin: guestOrigin }),
          },
        }, expiresAtMs: entry.expiresAtMs, commitBeforeMs: room.inviteExpiresAtMs },
      };
    });
  }

  function connection(roomId: string, room: Room, expiresAtMs: number, seat: RoomConnection['seat']): RoomConnection {
    return {
      room: view(roomId, room, expiresAtMs), seat, generation: room.generation ?? 0,
      generationStartedAtMs: room.generationStartedAtMs ?? null,
      ...(seat === 'guest' && room.guest?.origin !== undefined ? { guestOrigin: room.guest.origin } : {}),
    };
  }

  async function getRoomConnection(roomId: string, credential: string): Promise<RoomConnection> {
    const recordKey = roomKey(roomId);
    const seat = await authorizeRoom(credential);
    const entry = await storage.read<Room>(recordKey);
    checkRoom(entry?.value, seat, credential);
    if (!entry) throw new BackendError('not-found', 'Room is closed or expired');
    return connection(roomId, entry.value, entry.expiresAtMs, seat);
  }

  return {
    requireOwner,
    reserveGuest,
    getRoomConnection,

    async authenticateOwner({ passphrase, rateLimitSubject }) {
      validatePassphrase(passphrase);
      validateRateSubject(rateLimitSubject);
      await throttle('owner-login', rateLimitSubject, policy.ownerRate);
      await throttle('owner-login-global', 'deployment', policy.globalOwnerRate);
      if (inFlight >= policy.concurrentVerifications) {
        throw new BackendError('rate-limited', 'Passphrase verifier is busy', 1000);
      }
      inFlight++;
      try {
        if (!await verifyOwnerPassphrase(passphrase)) throw new BackendError('unauthorized', 'Invalid owner credentials');
      } finally {
        inFlight--;
      }
      for (let attempt = 0; attempt < 3; attempt++) {
        const token = issue('owner');
        const session = await storage.update<string, OwnerSession | null>('owner:' + digest(token), (entry, at) => {
          if (entry) return { result: null };
          const expiresAtMs = at + policy.ownerSessionMs;
          return { result: { token, expiresAtMs }, next: { value: ownerFingerprint, expiresAtMs } };
        });
        if (session) return session;
      }
      throw new BackendError('storage', 'Could not allocate owner session');
    },

    async logoutOwner(token) {
      if (!hasKind(token, 'owner')) return false;
      return storage.update<string, boolean>('owner:' + digest(token), (entry) => entry
        ? { result: true, next: null }
        : { result: false });
    },

    async createRoom(ownerToken, compatibility) {
      await requireOwner(ownerToken);
      const configured = compatibility === undefined ? undefined : applicationCompatibilitySchema.parse(compatibility);
      for (let attempt = 0; attempt < 3; attempt++) {
        const roomId = randomUUID();
        const created = await storage.update<Room, CreatedRoom | null>(roomKey(roomId), (entry, at) => {
          if (entry) return { result: null };
          const expiresAtMs = at + policy.roomMs;
          const invitation = newInvitation(expiresAtMs, at);
          const room: Room = {
            ...(configured === undefined ? {} : { compatibility: configured }),
            inviteDigest: digest(invitation.token), inviteExpiresAtMs: invitation.expiresAtMs, ownerReady: false,
          };
          return { result: { room: view(roomId, room, expiresAtMs), invitation }, next: { value: room, expiresAtMs } };
        });
        if (created) return created;
      }
      throw new BackendError('storage', 'Could not allocate room');
    },

    async renewInvitation(ownerToken, roomId) {
      await requireOwner(ownerToken);
      return storage.update<Room, Invitation>(roomKey(roomId), (entry, at) => {
        if (!entry) throw new BackendError('not-found', 'Room is closed or expired');
        if (entry.value.guest) throw new BackendError('occupied', 'Room already has a guest');
        const invitation = newInvitation(entry.expiresAtMs, at);
        return {
          result: invitation,
          next: {
            value: { ...entry.value, inviteDigest: digest(invitation.token), inviteExpiresAtMs: invitation.expiresAtMs },
            expiresAtMs: entry.expiresAtMs,
          },
        };
      });
    },

    async joinRoom({ roomId, invitationToken, retryProof, rateLimitSubject, compatibility, guestOrigin }) {
      roomKey(roomId);
      validateRateSubject(rateLimitSubject);
      await throttle('guest-join', rateLimitSubject, policy.guestRate);
      if (!hasKind(retryProof, 'retry')) throw new BackendError('invalid-input', 'Invalid admission retry proof');
      if (!hasKind(invitationToken, 'invite')) return { status: 'invalid-or-expired' };
      const invitationDigest = digest(invitationToken);
      const retryProofDigest = digest(retryProof);
      const result = await reserveGuest({
        roomId, invitationDigest, retryProofDigest, ...(compatibility === undefined ? {} : { compatibility }),
      ...(guestOrigin === undefined ? {} : { guestOrigin }),
      });
      if (!('reservationId' in result)) return result;
      return {
        status: result.status, roomId, expiresAtMs: result.expiresAtMs,
        guestToken: guestToken(key, roomId, result.reservationId, invitationDigest, retryProofDigest),
      };
    },

    async getRoom(roomId, credential) {
      return (await getRoomConnection(roomId, credential)).room;
    },

    async restartRoomConnection(roomId, credential, generation) {
      const recordKey = roomKey(roomId);
      integer(generation, 0, Number.MAX_SAFE_INTEGER, 'Room generation');
      const seat = await authorizeRoom(credential);
      return storage.update<Room, RoomConnection>(recordKey, (entry, at) => {
        checkRoom(entry?.value, seat, credential);
        if (!entry) throw new BackendError('not-found', 'Room is closed or expired');
        const room = entry.value;
        if (!room.guest || generation !== (room.generation ?? 0)) {
          return { result: connection(roomId, room, entry.expiresAtMs, seat) };
        }
        const updated: Room = {
          ...room, generation: generation + 1, generationStartedAtMs: at, ownerReady: false,
          guest: { ...room.guest, ready: false },
        };
        return {
          result: connection(roomId, updated, entry.expiresAtMs, seat),
          next: { value: updated, expiresAtMs: entry.expiresAtMs },
        };
      });
    },

    async leaveGuest(roomId, guestToken) {
      const recordKey = roomKey(roomId);
      if (!hasKind(guestToken, 'guest')) throw new BackendError('unauthorized', 'Valid room session required');
      await storage.update<Room, void>(recordKey, (entry) => {
        checkRoom(entry?.value, 'guest', guestToken);
        if (!entry) throw new BackendError('not-found', 'Room is closed or expired');
        const room = entry.value;
        const updated: Room = {
          ...(room.compatibility === undefined ? {} : { compatibility: room.compatibility }),
          inviteDigest: room.inviteDigest, inviteExpiresAtMs: 0, ownerReady: false,
          generation: (room.generation ?? 0) + 1,
        };
        return { result: undefined, next: { value: updated, expiresAtMs: entry.expiresAtMs } };
      });
    },

    async setReady(roomId, credential, ready, generation) {
      if (typeof ready !== 'boolean') throw new BackendError('invalid-input', 'Readiness must be boolean');
      const recordKey = roomKey(roomId);
      const seat = await authorizeRoom(credential);
      return storage.update<Room, RoomView>(recordKey, (entry) => {
        if (!entry) {
          if (seat === 'guest') throw new BackendError('unauthorized', 'Valid room session required');
          throw new BackendError('not-found', 'Room is closed or expired');
        }
        const room = entry.value;
        checkRoom(room, seat, credential);
        const guest = room.guest;
        if ((generation !== undefined && generation !== (room.generation ?? 0)) ||
            (seat === 'owner' ? room.ownerReady : guest?.ready) === ready) {
          return { result: view(roomId, room, entry.expiresAtMs) };
        }
        const updated = seat === 'owner' ? { ...room, ownerReady: ready }
          : guest ? { ...room, guest: { ...guest, ready } } : room;
        return {
          result: view(roomId, updated, entry.expiresAtMs),
          next: { value: updated, expiresAtMs: entry.expiresAtMs },
        };
      });
    },

    async closeRoom(ownerToken, roomId) {
      await requireOwner(ownerToken);
      return storage.update<Room, boolean>(roomKey(roomId), (entry) => entry
        ? { result: true, next: null }
        : { result: false });
    },
  };
}
