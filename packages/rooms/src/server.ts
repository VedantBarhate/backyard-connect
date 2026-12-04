import type { AtomicStore, Backend } from '@backyard-connect/core/server';
import {
  createHttpRateLimiter, createOwnerSessionHttp, createRoomOperations, errorResponse, guestBearer, HttpFault,
  json, localAuthActions, readBody, roomActions,
} from '@backyard-connect/signaling/server';
import type { TurnIssuer } from '@backyard-connect/signaling/server';
import { roomIdSchema } from '@backyard-connect/signaling';
import { z } from 'zod';
import { formatInvitation, parseInvitation } from './wire.js';

const action = z.discriminatedUnion('action', [
  ...localAuthActions,
  z.strictObject({ action: z.literal('create') }),
  z.strictObject({ action: z.literal('renew'), roomId: roomIdSchema }),
  z.strictObject({ action: z.literal('join'), code: z.string().max(89), proof: z.string().length(47) }),
  ...roomActions,
]);

export interface RoomsHandlerOptions {
  backend: Backend;
  store: AtomicStore;
  /** Exact HTTPS public origin, or an HTTP loopback origin for development. */
  origin: string;
  /** Supplied by the hosting adapter from trusted connection metadata. */
  rateLimitSubject: (request: Request) => string;
  now?: () => number;
  issueTurn?: TurnIssuer;
}

/** One same-instance JSON endpoint. Hosting and credential storage stay in the caller. */
export function createRoomsHandler({ backend, store, origin, rateLimitSubject, now = Date.now, issueTurn }: RoomsHandlerOptions) {
  const url = new URL(origin);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  if (url.origin !== origin || (url.protocol !== 'https:' && !(url.protocol === 'http:' && loopback))) {
    throw new Error('Rooms requires an exact HTTPS origin or an HTTP loopback origin');
  }
  const secure = url.protocol === 'https:';
  const owner = createOwnerSessionHttp(backend, secure ? '__Host-backyard-owner' : 'backyard-owner-local', secure, now);
  const operations = createRoomOperations(backend, store, now, issueTurn);
  const throttle = createHttpRateLimiter(store, now);

  return async function handleRooms(request: Request): Promise<Response> {
    if (request.method !== 'POST') return json({ error: 'method-not-allowed' }, 405, { Allow: 'POST' });
    if (request.headers.get('origin') !== origin) return json({ error: 'forbidden-origin' }, 403);
    try {
      const parsed = action.safeParse(await readBody(request));
      if (!parsed.success) throw new HttpFault(400, 'invalid-input');
      const input = parsed.data;
      switch (input.action) {
        case 'login': return await owner.login(input.passphrase, rateLimitSubject(request));
        case 'logout': return await owner.logout(request);
        case 'create': {
          const created = await backend.createRoom(owner.read(request));
          return json({
            room: created.room, seat: 'owner', generation: 0, generationStartedAtMs: null,
            invitation: { code: formatInvitation(created.room.roomId, created.invitation.token), expiresAtMs: created.invitation.expiresAtMs },
          }, 201);
        }
        case 'renew': {
          const invitation = await backend.renewInvitation(owner.read(request), input.roomId);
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
          return json({ ...snapshot, token: joined.guestToken, ...(issueTurn ? { turnAvailable: true } : {}) }, joined.status === 'reserved' ? 201 : 200);
        }
        default: return await operations(input, request.headers.has('authorization') ? guestBearer(request) : owner.read(request));
      }
    } catch (error) {
      return errorResponse(error);
    }
  };
}
