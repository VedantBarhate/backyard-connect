import { BackendError, createRateLimiter } from '@backyard-connect/core/server';
import type { AtomicStore, Backend } from '@backyard-connect/core/server';
import { signalMessageSchema } from '@backyard-connect/protocol';
import { z } from 'zod';
import { roomMailboxes } from './mailbox.js';
import { formatInvitation, MAILBOX_LIMIT, parseInvitation, REQUEST_LIMIT, ROOM_ID } from './wire.js';

const id = z.string().length(36).regex(ROOM_ID);
const generation = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const room = { roomId: id };
const action = z.discriminatedUnion('action', [
  z.strictObject({ action: z.literal('login'), passphrase: z.string().min(1).max(1024) }),
  z.strictObject({ action: z.literal('logout') }),
  z.strictObject({ action: z.literal('create') }),
  z.strictObject({ action: z.literal('renew'), ...room }),
  z.strictObject({ action: z.literal('join'), code: z.string().max(89), proof: z.string().length(47) }),
  z.strictObject({ action: z.literal('sync'), ...room, generation, cursor: z.number().int().min(0).max(MAILBOX_LIMIT) }),
  z.strictObject({ action: z.literal('signal'), ...room, generation, message: signalMessageSchema }),
  z.strictObject({ action: z.literal('ready'), ...room, generation, ready: z.boolean() }),
  z.strictObject({ action: z.literal('restart'), ...room, generation }),
  z.strictObject({ action: z.literal('leave'), ...room }),
]);

export interface RoomsHandlerOptions {
  backend: Backend;
  store: AtomicStore;
  /** Exact HTTPS public origin, or an HTTP loopback origin for development. */
  origin: string;
  /** Supplied by the hosting adapter from trusted connection metadata. */
  rateLimitSubject: (request: Request) => string;
  now?: () => number;
}

class HttpFault extends Error {
  constructor(readonly status: number, readonly code: string) { super(code); }
}

function json(value: unknown, status = 200, headers: HeadersInit = {}): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set('Cache-Control', 'no-store');
  responseHeaders.set('X-Content-Type-Options', 'nosniff');
  return Response.json(value, { status, headers: responseHeaders });
}

async function readBody(request: Request): Promise<unknown> {
  if (request.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase() !== 'application/json') {
    throw new HttpFault(415, 'unsupported-content-type');
  }
  const size = request.headers.get('content-length');
  if (size && Number(size) > REQUEST_LIMIT) throw new HttpFault(413, 'request-too-large');
  if (!request.body) throw new HttpFault(400, 'invalid-input');
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let text = '';
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > REQUEST_LIMIT) throw new HttpFault(413, 'request-too-large');
      text += decoder.decode(part.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode()) as unknown;
  } catch (error) {
    void reader.cancel().catch(() => {});
    if (error instanceof HttpFault) throw error;
    throw new HttpFault(400, 'invalid-input');
  } finally {
    reader.releaseLock();
  }
}

function errorResponse(error: unknown): Response {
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

/** One same-instance JSON endpoint. Hosting and credential storage stay in the caller. */
export function createRoomsHandler({ backend, store, origin, rateLimitSubject, now = Date.now }: RoomsHandlerOptions) {
  const url = new URL(origin);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.origin !== origin || (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))) {
    throw new Error('Rooms requires an exact HTTPS origin or an HTTP loopback origin');
  }
  const secure = url.protocol === 'https:';
  const cookieName = secure ? '__Host-backyard-owner' : 'backyard-owner-local';
  const mailboxes = roomMailboxes(store, now);
  const limit = createRateLimiter(store, now);

  function owner(request: Request): string {
    const prefix = cookieName + '=';
    return request.headers.get('cookie')?.split(';').map((pair) => pair.trim())
      .find((pair) => pair.startsWith(prefix))?.slice(prefix.length) ?? '';
  }

  function credential(request: Request): string {
    const authorization = request.headers.get('authorization');
    if (authorization === null) return owner(request);
    if (!/^Bearer bg1_[A-Za-z0-9_-]{43}$/.test(authorization) || authorization.length !== 54) {
      throw new HttpFault(401, 'unauthorized');
    }
    return authorization.slice(7);
  }

  function ownerCookie(token: string, age: number): string {
    const base = cookieName + '=' + token + '; Path=/; HttpOnly; SameSite=Strict; Max-Age=' + age;
    return secure ? base + '; Secure' : base;
  }

  async function throttle(scope: string, subject: string, perMinute: number): Promise<void> {
    const result = await limit(scope, subject, { limit: perMinute, windowMs: 60_000 });
    if (!result.allowed) throw new BackendError('rate-limited', 'Rooms request rate exceeded', result.retryAfterMs);
  }

  return async function handleRooms(request: Request): Promise<Response> {
    if (request.method !== 'POST') return json({ error: 'method-not-allowed' }, 405, { Allow: 'POST' });
    if (request.headers.get('origin') !== origin) return json({ error: 'forbidden-origin' }, 403);
    try {
      const parsed = action.safeParse(await readBody(request));
      if (!parsed.success) throw new HttpFault(400, 'invalid-input');
      const input = parsed.data;
      switch (input.action) {
        case 'login': {
          const session = await backend.authenticateOwner({ passphrase: input.passphrase, rateLimitSubject: rateLimitSubject(request) });
          const age = Math.max(0, Math.floor((session.expiresAtMs - now()) / 1000));
          return json({ expiresAtMs: session.expiresAtMs }, 200, { 'Set-Cookie': ownerCookie(session.token, age) });
        }
        case 'logout':
          await backend.logoutOwner(owner(request));
          return json({ ok: true }, 200, { 'Set-Cookie': ownerCookie('', 0) });
        case 'create': {
          const created = await backend.createRoom(owner(request));
          return json({
            room: created.room, seat: 'owner', generation: 0, generationStartedAtMs: null,
            invitation: { code: formatInvitation(created.room.roomId, created.invitation.token), expiresAtMs: created.invitation.expiresAtMs },
          }, 201);
        }
        case 'renew': {
          const invitation = await backend.renewInvitation(owner(request), input.roomId);
          return json({ code: formatInvitation(input.roomId, invitation.token), expiresAtMs: invitation.expiresAtMs });
        }
        case 'join': {
          const subject = rateLimitSubject(request);
          await throttle('rooms-admission', subject, 30);
          const invitation = parseInvitation(input.code);
          if (!invitation) throw new HttpFault(404, 'invalid-invite');
          const joined = await backend.joinRoom({
            roomId: invitation.roomId, invitationToken: invitation.token, retryProof: input.proof, rateLimitSubject: subject,
          });
          if (joined.status === 'occupied') throw new HttpFault(409, 'occupied');
          if (!('guestToken' in joined)) throw new HttpFault(404, 'invalid-invite');
          const snapshot = await backend.getRoomConnection(invitation.roomId, joined.guestToken);
          return json({ ...snapshot, token: joined.guestToken }, joined.status === 'reserved' ? 201 : 200);
        }
        default: {
          const token = credential(request);
          const snapshot = await backend.getRoomConnection(input.roomId, token);
          const subject = input.roomId + ':' + snapshot.seat;
          switch (input.action) {
            case 'sync': {
              await throttle('rooms-sync', subject, 300);
              const cursor = input.generation === snapshot.generation ? input.cursor : 0;
              const batch = snapshot.room.guestPresent
                ? await mailboxes.read(snapshot, cursor)
                : { signals: [], nextCursor: 0, signalingExpired: false };
              return json({ ...snapshot, ...batch });
            }
            case 'signal':
              if (!snapshot.room.guestPresent || input.generation !== snapshot.generation) throw new HttpFault(409, 'stale-generation');
              if (input.message.kind === 'description' && input.message.role !== (snapshot.seat === 'owner' ? 'offer' : 'answer')) {
                throw new HttpFault(400, 'invalid-signal-role');
              }
              await throttle('rooms-signal', subject, 200);
              if (!await mailboxes.publish(snapshot, input.message)) throw new HttpFault(409, 'mailbox-closed');
              return json({ ok: true });
            case 'ready':
              await throttle('rooms-controls', subject, 60);
              await backend.setReady(input.roomId, token, input.ready, input.generation);
              return json(await backend.getRoomConnection(input.roomId, token));
            case 'restart':
              await throttle('rooms-controls', subject, 60);
              return json(await backend.restartRoomConnection(input.roomId, token, input.generation));
            case 'leave':
              if (snapshot.seat === 'owner') await backend.closeRoom(token, input.roomId);
              else await backend.leaveGuest(input.roomId, token);
              return json({ ok: true });
          }
        }
      }
    } catch (error) {
      return errorResponse(error);
    }
  };
}
