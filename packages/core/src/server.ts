export interface GuestReservation {
  roomId: string;
  /** Digest of a cryptographically random, room-scoped invitation. */
  invitationDigest: string;
  /** Digest of a high-entropy retry proof scoped to this admission attempt. */
  retryProofDigest: string;
}

export type ReservationResult =
  | { status: 'reserved' | 'already-reserved'; reservationId: string; expiresAtMs: number }
  | { status: 'invalid-or-expired' | 'occupied' };

/**
 * Atomically checks expiry and the invitation digest, consumes the invite and reserves the guest
 * seat. An exact authorized retry returns the same reservation while it remains valid.
 * A reservation ID is a record identifier, not a session credential.
 */
export interface RoomAdmissionStore {
  reserveGuest(request: GuestReservation): Promise<ReservationResult>;
}
