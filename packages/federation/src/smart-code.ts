import { applicationCompatibilitySchema } from '@backyard-connect/protocol';
import { roomIdSchema } from '@backyard-connect/signaling';
import { z } from 'zod';

const PREFIX = 'BYC1.';
export const MAX_SMART_CODE_LENGTH = 2048;
const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);
const RESERVED = new Set(['localhost', 'local', 'internal', 'lan', 'home', 'test', 'invalid', 'example', 'onion']);
export const inviteSchema = z.string().length(47).regex(/^bi1_[A-Za-z0-9_-]{43}$/);
export const guestTokenSchema = z.string().length(47).regex(/^bg1_[A-Za-z0-9_-]{43}$/);
const payload = z.strictObject({
  v: z.literal(1),
  origin: z.string().min(1).max(320),
  roomId: roomIdSchema,
  invite: inviteSchema,
  compatibility: applicationCompatibilitySchema,
});
export type SmartRoomCode = z.infer<typeof payload>;

export function federationOrigin(input: string, allowLoopbackHttp = false): string {
  if (typeof input !== 'string' || input.length > 320) throw new Error('Invalid Federation origin');
  const url = new URL(input);
  if (input !== url.origin) throw new Error('Expected an exact origin without credentials, path, or query');
  const loopback = LOOPBACK.has(url.hostname);
  if (allowLoopbackHttp && url.protocol === 'http:' && loopback) return url.origin;
  const parts = url.hostname.split('.');
  const suffix = parts.at(-1) ?? '';
  if (url.protocol !== 'https:' || loopback || url.port || parts.length < 2 ||
      RESERVED.has(suffix) || !/^[a-z][a-z0-9-]+$/.test(suffix) ||
      parts.some((part) => !/^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(part))) {
    throw new Error('An HTTPS DNS origin is required');
  }
  return url.origin;
}

function encodeBytes(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function encodeSmartRoomCode(value: SmartRoomCode, allowLoopbackHttp = false): string {
  const parsed = payload.parse(value);
  federationOrigin(parsed.origin, allowLoopbackHttp);
  const code = PREFIX + encodeBytes(new TextEncoder().encode(JSON.stringify(parsed)));
  if (code.length > MAX_SMART_CODE_LENGTH) throw new Error('Smart Room Code is too large');
  return code;
}

export function decodeSmartRoomCode(input: string, allowLoopbackHttp = false): SmartRoomCode {
  try {
    if (typeof input !== 'string' || input.length > MAX_SMART_CODE_LENGTH) throw new Error();
    const code = input.trim();
    const encoded = code.slice(PREFIX.length);
    if (!code.startsWith(PREFIX) || !encoded || /[^A-Za-z0-9_-]/.test(encoded)) throw new Error();
    const binary = atob(encoded.replace(/-/g, '+').replace(/_/g, '/'));
    const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
    if (encodeBytes(bytes) !== encoded) throw new Error();
    const parsed = payload.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)));
    federationOrigin(parsed.origin, allowLoopbackHttp);
    return parsed;
  } catch {
    throw new Error('Invalid Smart Room Code');
  }
}
