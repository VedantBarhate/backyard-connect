import { ROOM_ID } from '@backyard-connect/signaling';

const INVITATION = /^byr1\.([0-9a-f-]{36})\.(bi1_[A-Za-z0-9_-]{43})$/;

export function formatInvitation(roomId: string, token: string): string {
  return 'byr1.' + roomId + '.' + token;
}

export function parseInvitation(code: string): { roomId: string; token: string } | undefined {
  if (code.length !== 89) return;
  const match = INVITATION.exec(code);
  if (match?.[1] && ROOM_ID.test(match[1]) && match[2]) return { roomId: match[1], token: match[2] };
}
