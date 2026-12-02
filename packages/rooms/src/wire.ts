import type { SignalMessage } from '@backyard-connect/protocol';

export const MAILBOX_LIMIT = 129;
export const REQUEST_LIMIT = 132 * 1024;
export const ROOM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const INVITATION = /^byr1\.([0-9a-f-]{36})\.(bi1_[A-Za-z0-9_-]{43})$/;

export interface RoomView {
  roomId: string;
  expiresAtMs: number;
  guestPresent: boolean;
  ownerReady: boolean;
  guestReady: boolean;
  allReady: boolean;
}

export interface RoomSnapshot {
  room: RoomView;
  seat: 'owner' | 'guest';
  generation: number;
  generationStartedAtMs: number | null;
}

export interface Invite {
  code: string;
  expiresAtMs: number;
}

export interface GuestAccess { roomId: string; token: string }

export interface SyncReply extends RoomSnapshot {
  signals: SignalMessage[];
  nextCursor: number;
  signalingExpired: boolean;
}

export function formatInvitation(roomId: string, token: string): string {
  return 'byr1.' + roomId + '.' + token;
}

export function parseInvitation(code: string): { roomId: string; token: string } | undefined {
  if (code.length !== 89) return;
  const match = INVITATION.exec(code);
  if (match?.[1] && ROOM_ID.test(match[1]) && match[2]) return { roomId: match[1], token: match[2] };
}
