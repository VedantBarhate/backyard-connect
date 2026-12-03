import { Buffer } from 'node:buffer';
import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { BackendError } from './server-storage.js';

const VERIFIER = /^scrypt-v1\$([A-Za-z0-9_-]{22})\$([A-Za-z0-9_-]{43})$/;
const SCRYPT_OPTIONS = { N: 2 ** 17, r: 8, p: 1, maxmem: 192 * 1024 ** 2 };
const BASE64URL_32 = /^[A-Za-z0-9_-]{43}$/;
const PREFIX = { owner: 'bo1_', invite: 'bi1_', retry: 'br1_', guest: 'bg1_' } as const;
type CredentialKind = keyof typeof PREFIX;

export function validatePassphrase(value: unknown): asserts value is string {
  if (typeof value !== 'string' || value.length === 0 || Buffer.byteLength(value, 'utf8') > 1024) {
    throw new BackendError('invalid-input', 'Passphrase must be between 1 and 1024 UTF-8 bytes');
  }
  if (Buffer.from(value, 'utf8').toString('utf8') !== value) {
    throw new BackendError('invalid-input', 'Passphrase must be well-formed Unicode');
  }
}

function verifierParts(verifier: string): { salt: Buffer; expected: Buffer } {
  const match = VERIFIER.exec(verifier);
  if (match?.[0] !== verifier || !match?.[1] || !match[2]) throw new BackendError('invalid-input', 'Invalid owner passphrase verifier');
  const salt = Buffer.from(match[1], 'base64url');
  const expected = Buffer.from(match[2], 'base64url');
  if (salt.toString('base64url') !== match[1] || expected.toString('base64url') !== match[2]) {
    throw new BackendError('invalid-input', 'Invalid owner passphrase verifier');
  }
  return { salt, expected };
}

function derive(passphrase: string, salt: Buffer): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scrypt(passphrase, salt, 32, SCRYPT_OPTIONS, (error, key) => {
      if (error) reject(new BackendError('invalid-input', 'Passphrase verification could not be performed'));
      else resolve(key);
    });
  });
}

export async function createPassphraseVerifier(
  passphrase: string,
  { salt = randomBytes(16) }: { /** A unique, high-entropy salt shared by workers when they must derive the same verifier. */ salt?: Uint8Array } = {},
): Promise<string> {
  validatePassphrase(passphrase);
  if ([...passphrase].length < 12) throw new BackendError('invalid-input', 'Use at least 12 characters for the passphrase');
  if (salt.byteLength !== 16) throw new BackendError('invalid-input', 'Passphrase salt must be 16 bytes');
  const saltBytes = Buffer.from(salt);
  return 'scrypt-v1$' + saltBytes.toString('base64url') + '$' + (await derive(passphrase, saltBytes)).toString('base64url');
}

export function passphraseVerifier(verifier: string): (passphrase: string) => Promise<boolean> {
  const { salt, expected } = verifierParts(verifier);
  return async (passphrase) => {
    validatePassphrase(passphrase);
    return timingSafeEqual(await derive(passphrase, salt), expected);
  };
}

export async function verifyPassphrase(passphrase: string, verifier: string): Promise<boolean> {
  return passphraseVerifier(verifier)(passphrase);
}

export function createGuestTokenKey(): string { return randomBytes(32).toString('base64url'); }

export function guestKey(value: string): Buffer {
  if (typeof value !== 'string' || value.length !== 43 || !BASE64URL_32.test(value)) {
    throw new BackendError('invalid-input', 'Guest token key must be 32 bytes encoded as base64url');
  }
  const key = Buffer.from(value, 'base64url');
  if (key.toString('base64url') !== value) throw new BackendError('invalid-input', 'Invalid guest token key encoding');
  return key;
}

export function issue(kind: Exclude<CredentialKind, 'guest'>): string {
  return PREFIX[kind] + randomBytes(32).toString('base64url');
}

export function createAdmissionRetryProof(): string { return issue('retry'); }

export function hasKind(value: unknown, kind: CredentialKind): value is string {
  return typeof value === 'string' && value.length === PREFIX[kind].length + 43 && value.startsWith(PREFIX[kind]) &&
    BASE64URL_32.test(value.slice(PREFIX[kind].length));
}

export function digest(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

export function sameDigest(left: string, right: string): boolean {
  const a = Buffer.from(left, 'utf8');
  const b = Buffer.from(right, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export function guestToken(key: Buffer, roomId: string, reservationId: string, invite: string, retry: string): string {
  return PREFIX.guest + createHmac('sha256', key)
    .update(JSON.stringify(['backyard-guest-v1', roomId, reservationId, invite, retry]))
    .digest('base64url');
}
