import type { ApplicationCompatibility } from '@backyard-connect/protocol';

export { createBackend } from './server-backend.js';
export type { Backend, BackendOptions, BackendPolicy, CreatedRoom, GuestJoinResult, Invitation, OwnerSession, RoomConnection, RoomView } from './server-backend.js';
export { createAdmissionRetryProof, createGuestTokenKey, createPassphraseVerifier, verifyPassphrase } from './server-credentials.js';
export { createRateLimiter } from './server-rate-limit.js';
export type { RateLimitPolicy, RateLimitResult } from './server-rate-limit.js';
export { BackendError, records as createAtomicRecords } from './server-storage.js';
export type { AtomicStore, BackendErrorCode, StoreReplacement } from './server-storage.js';

export interface GuestReservation {
  roomId: string;
  /** Digest of a cryptographically random, room-scoped invitation. */
  invitationDigest: string;
  /** Digest of a high-entropy retry proof scoped to this admission attempt. */
  retryProofDigest: string;
  compatibility?: ApplicationCompatibility;
  guestOrigin?: string;
}

export type ReservationResult =
  | { status: 'reserved' | 'already-reserved'; reservationId: string; expiresAtMs: number }
  | { status: 'invalid-or-expired' | 'occupied' | 'incompatible' };

/** Trusted server port. Public join handlers should call joinRoom to enforce rate limits and validate credentials. */
export interface RoomAdmissionStore {
  reserveGuest(request: GuestReservation): Promise<ReservationResult>;
}
