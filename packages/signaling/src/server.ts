import { BackendError, createRateLimiter } from '@backyard-connect/core/server';
import type { AtomicStore, Backend } from '@backyard-connect/core/server';
import { signalMessageSchema } from '@backyard-connect/protocol';
import { z } from 'zod';
import { roomMailboxes } from './mailbox.js';
import { generationSchema, JsonBodyTooLarge, MAILBOX_LIMIT, managedTurnSchema, readBoundedJson, REQUEST_LIMIT, roomIdSchema } from './wire.js';
import type { ManagedTurn } from './wire.js';

const roomId = { roomId: roomIdSchema };
export const roomActions = [
  z.strictObject({ action: z.literal('sync'), ...roomId, generation: generationSchema, cursor: z.number().int().min(0).max(MAILBOX_LIMIT) }),
  z.strictObject({ action: z.literal('signal'), ...roomId, generation: generationSchema, message: signalMessageSchema }),
  z.strictObject({ action: z.literal('turn'), ...roomId, generation: generationSchema }),
  z.strictObject({ action: z.literal('ready'), ...roomId, generation: generationSchema, ready: z.boolean() }),
  z.strictObject({ action: z.literal('restart'), ...roomId, generation: generationSchema }),
  z.strictObject({ action: z.literal('leave'), ...roomId }),
] as const;
export const roomActionSchema = z.discriminatedUnion('action', roomActions);
export const localAuthActions = [
  z.strictObject({ action: z.literal('login'), passphrase: z.string().min(1).max(1024) }),
  z.strictObject({ action: z.literal('logout') }),
] as const;

export function guestBearer(request: Request): string {
  const authorization = request.headers.get('authorization') ?? '';
  if (!/^Bearer bg1_[A-Za-z0-9_-]{43}$/.test(authorization) || authorization.length !== 54) {
    throw new HttpFault(401, 'unauthorized');
  }
  return authorization.slice(7);
}

export class HttpFault extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}

export function json(value: unknown, status = 200, headers: HeadersInit = {}): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('Cache-Control', 'no-store');
  responseHeaders.set('X-Content-Type-Options', 'nosniff');
  return Response.json(value, { status, headers: responseHeaders });
}

export async function readBody(request: Request): Promise<unknown> {
  if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw new HttpFault(415, 'unsupported-content-type');
  }
  const size = request.headers.get('content-length');
  if (size && Number(size) > REQUEST_LIMIT) throw new HttpFault(413, 'request-too-large');
  if (!request.body) throw new HttpFault(400, 'invalid-input');
  try {
    return await readBoundedJson(request.body, REQUEST_LIMIT);
  } catch (error) {
    if (error instanceof JsonBodyTooLarge) throw new HttpFault(413, 'request-too-large');
    throw new HttpFault(400, 'invalid-input');
  }
}

export function errorResponse(error: unknown): Response {
  if (error instanceof HttpFault) return json({ error: error.code }, error.status);
  if (error instanceof BackendError) {
    switch (error.code) {
      case 'invalid-input': return json({ error: error.code }, 400);
      case 'unauthorized': return json({ error: error.code }, 401);
      case 'not-found': return json({ error: error.code }, 404);
      case 'occupied': return json({ error: error.code }, 409);
      case 'rate-limited': return json({ error: error.code }, 429, {
        'Retry-After': String(Math.max(1, Math.ceil((error.retryAfterMs ?? 1000) / 1000))),
      });
      case 'storage': return json({ error: 'unavailable' }, 503);
    }
  }
  return json({ error: 'unavailable' }, 503);
}

export function createHttpRateLimiter(store: AtomicStore, now: () => number) {
  const limit = createRateLimiter(store, now);
  return async (scope: string, subject: string, perMinute: number): Promise<void> => {
    const result = await limit(scope, subject, { limit: perMinute, windowMs: 60_000 });
    if (!result.allowed) throw new BackendError('rate-limited', 'Request rate exceeded', result.retryAfterMs);
  };
}

export function createOwnerSessionHttp(
  backend: Backend, cookieName: string, secure: boolean, now: () => number,
) {
  function read(request: Request): string {
    const prefix = cookieName + '=';
    return request.headers.get('cookie')?.split(';').map((pair) => pair.trim())
      .find((pair) => pair.startsWith(prefix))?.slice(prefix.length) ?? '';
  }
  function cookie(token: string, age: number): string {
    const base = cookieName + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age;
    return secure ? base + '; Secure' : base;
  }
  return {
    read,
    async login(passphrase: string, rateLimitSubject: string) {
      const session = await backend.authenticateOwner({ passphrase, rateLimitSubject });
      const age = Math.max(0, Math.floor((session.expiresAtMs - now()) / 1000));
      return json({ expiresAtMs: session.expiresAtMs }, 200, { 'Set-Cookie': cookie(session.token, age) });
    },
    async logout(request: Request) {
      await backend.logoutOwner(read(request));
      return json({ ok: true }, 200, { 'Set-Cookie': cookie('', 0) });
    },
  };
}

export type TurnIssuer = () => Promise<ManagedTurn>;

export function createRoomOperations(backend: Backend, store: AtomicStore, now: () => number, issueTurn?: TurnIssuer) {
  const mailboxes = roomMailboxes(store, now);
  const throttle = createHttpRateLimiter(store, now);
  return async (input: z.infer<typeof roomActionSchema>, token: string, guestOrigin?: string): Promise<Response> => {
    const snapshot = await backend.getRoomConnection(input.roomId, token);
    if (snapshot.seat === 'guest' && snapshot.guestOrigin !== guestOrigin) throw new HttpFault(401, 'unauthorized');
    const subject = input.roomId + ':' + snapshot.seat;
    switch (input.action) {
      case 'sync': {
        await throttle('rooms-sync', subject, 300);
        const cursor = input.generation === snapshot.generation ? input.cursor : 0;
        const batch = snapshot.room.guestPresent
          ? await mailboxes.read(snapshot, cursor)
          : { signals: [], nextCursor: 0, signalingExpired: false };
        return json({ ...snapshot, ...batch, ...(issueTurn ? { turnAvailable: true } : {}) });
      }
      case 'signal':
        if (!snapshot.room.guestPresent || input.generation !== snapshot.generation) throw new HttpFault(409, 'stale-generation');
        if (input.message.kind === 'description' && input.message.role !== (snapshot.seat === 'owner' ? 'offer' : 'answer')) {
          throw new HttpFault(400, 'invalid-signal-role');
        }
        await throttle('rooms-signal', subject, 200);
        if (!await mailboxes.publish(snapshot, input.message)) throw new HttpFault(409, 'mailbox-closed');
        return json({ ok: true });
      case 'turn': {
        if (!issueTurn) throw new HttpFault(503, 'turn-unavailable');
        if (!snapshot.room.guestPresent || input.generation !== snapshot.generation) throw new HttpFault(409, 'stale-generation');
        await throttle('rooms-turn-seat', subject, 4);
        await throttle('rooms-turn-deployment', 'all-rooms', 12);
        let turn: ManagedTurn;
        try {
          turn = managedTurnSchema.parse(await issueTurn());
        } catch {
          throw new HttpFault(503, 'turn-unavailable');
        }
        const current = await backend.getRoomConnection(input.roomId, token);
        if (!current.room.guestPresent || current.generation !== input.generation) throw new HttpFault(409, 'stale-generation');
        return json(turn);
      }
      case 'ready':
        await throttle('rooms-controls', subject, 60);
        await backend.setReady(input.roomId, token, input.ready, input.generation);
        return json(await backend.getRoomConnection(input.roomId, token));
      case 'restart':
        await throttle('rooms-controls', subject, 60);
        return json({
          ...await backend.restartRoomConnection(input.roomId, token, input.generation),
          ...(issueTurn ? { turnAvailable: true } : {}),
        });
      case 'leave':
        if (snapshot.seat === 'owner') await backend.closeRoom(token, input.roomId);
        else await backend.leaveGuest(input.roomId, token);
        return json({ ok: true });
    }
  };
}
