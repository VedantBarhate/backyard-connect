import type { AtomicStore, Backend } from '@backyard-connect/core/server';
import { applicationCompatibilitySchema, compatibleApplication, PROTOCOL_VERSION } from '@backyard-connect/protocol';
import { roomIdSchema } from '@backyard-connect/signaling';
import {
  createHttpRateLimiter, createOwnerSessionHttp, createRoomOperations, errorResponse, guestBearer, HttpFault,
  json, localAuthActions, readBody, roomActionSchema, roomActions,
} from '@backyard-connect/signaling/server';
import type { TurnIssuer } from '@backyard-connect/signaling/server';
import { z } from 'zod';
import { encodeSmartRoomCode, federationOrigin, inviteSchema } from './smart-code.js';

const localInput = z.discriminatedUnion('action', [
  ...localAuthActions,
  z.strictObject({ action: z.literal('authorize') }),
  z.strictObject({ action: z.literal('create') }),
  z.strictObject({ action: z.literal('renew'), roomId: roomIdSchema }),
  ...roomActions,
]);
const joinSchema = z.strictObject({
  action: z.literal('join'),
  roomId: roomIdSchema,
  invite: inviteSchema,
  proof: z.string().length(47),
  compatibility: applicationCompatibilitySchema,
});

export interface FederationHandlerOptions {
  backend: Backend;
  store: AtomicStore;
  origin: string;
  /** When supplied, restrict admission and guest requests to these origins. */
  allowedRemoteOrigins?: readonly string[];
  appId: string;
  appVersion: string;
  rateLimitSubject(request: Request): string;
  allowLoopbackHttp?: boolean;
  now?: () => number;
  issueTurn?: TurnIssuer;
}

export function createFederationHandlers({
  backend, store, origin: inputOrigin, allowedRemoteOrigins, appId, appVersion,
  rateLimitSubject, allowLoopbackHttp = false, now = Date.now, issueTurn,
}: FederationHandlerOptions) {
  const origin = federationOrigin(inputOrigin, allowLoopbackHttp);
  const allowed = allowedRemoteOrigins && new Set(allowedRemoteOrigins.map((value) => federationOrigin(value, allowLoopbackHttp)));
  const compatibility = applicationCompatibilitySchema.parse({ protocolVersion: PROTOCOL_VERSION, appId, appVersion });
  const url = new URL(origin);
  const secure = url.protocol === 'https:';
  const owner = createOwnerSessionHttp(backend,
    secure ? '__Host-backyard-federation-owner' : 'backyard-federation-owner-' + (url.port || '80'), secure, now);
  const operations = createRoomOperations(backend, store, now, issueTurn);
  const throttle = createHttpRateLimiter(store, now);

  function invitation(roomId: string, data: { token: string; expiresAtMs: number }) {
    return {
      code: encodeSmartRoomCode({ v: 1, origin, roomId, invite: data.token, compatibility }, allowLoopbackHttp),
      expiresAtMs: data.expiresAtMs,
    };
  }

  async function local(request: Request): Promise<Response> {
    if (request.method !== 'POST') return json({ error: 'method-not-allowed' }, 405, { Allow: 'POST' });
    if (request.headers.get('origin') !== origin) return json({ error: 'forbidden-origin' }, 403);
    try {
      const parsed = localInput.safeParse(await readBody(request));
      if (!parsed.success) throw new HttpFault(400, 'invalid-input');
      const input = parsed.data;
      switch (input.action) {
        case 'login': return await owner.login(input.passphrase, rateLimitSubject(request));
        case 'logout': return await owner.logout(request);
        case 'authorize':
          await backend.requireOwner(owner.read(request));
          return json({ compatibility });
        case 'create': {
          const created = await backend.createRoom(owner.read(request), compatibility);
          return json({
            room: created.room, seat: 'owner', generation: 0, generationStartedAtMs: null,
            invitation: invitation(created.room.roomId, created.invitation),
          }, 201);
        }
        case 'renew':
          return json(invitation(input.roomId, await backend.renewInvitation(owner.read(request), input.roomId)));
        default: return await operations(input, owner.read(request));
      }
    } catch (error) {
      return errorResponse(error);
    }
  }

  async function handleRemote(request: Request, requesting: string): Promise<Response> {
    const input: unknown = await readBody(request);
    if (!input || typeof input !== 'object' || !('action' in input)) throw new HttpFault(400, 'invalid-input');
    if (input.action === 'join') {
      const subject = rateLimitSubject(request);
      await throttle('federation-admission', subject, 30);
      const parsed = joinSchema.safeParse(input);
      if (!parsed.success) throw new HttpFault(400, 'invalid-input');
      const { roomId, invite, proof, compatibility: actual } = parsed.data;
      if (!compatibleApplication(compatibility, actual)) throw new HttpFault(409, 'incompatible');
      const joined = await backend.joinRoom({
        roomId, invitationToken: invite, retryProof: proof, rateLimitSubject: subject, compatibility: actual, guestOrigin: requesting,
      });
      if (!('guestToken' in joined)) {
        if (joined.status === 'invalid-or-expired') throw new HttpFault(404, 'invalid-invite');
        throw new HttpFault(409, joined.status);
      }
      const snapshot = await backend.getRoomConnection(roomId, joined.guestToken);
      return json({ ...snapshot, token: joined.guestToken, ...(issueTurn ? { turnAvailable: true } : {}) }, joined.status === 'reserved' ? 201 : 200);
    }
    const parsed = roomActionSchema.safeParse(input);
    if (!parsed.success) throw new HttpFault(400, 'invalid-input');
    return operations(parsed.data, guestBearer(request), requesting);
  }

  async function remote(request: Request): Promise<Response> {
    const requestOrigin = request.headers.get('origin') ?? '';
    let requesting: string;
    try {
      requesting = federationOrigin(requestOrigin, allowLoopbackHttp);
    } catch {
      return json({ error: 'forbidden-origin' }, 403, { Vary: 'Origin' });
    }
    if (requesting === origin || (allowed && !allowed.has(requesting))) {
      return json({ error: 'forbidden-origin' }, 403, { Vary: 'Origin' });
    }
    const headers = {
      'Access-Control-Allow-Origin': requesting,
      'Access-Control-Allow-Methods': 'POST',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Access-Control-Expose-Headers': 'Retry-After',
      Vary: 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers',
    };
    if (request.method === 'OPTIONS') {
      const requestedHeaders = (request.headers.get('access-control-request-headers') ?? '').toLowerCase().split(',');
      if (request.headers.get('access-control-request-method') !== 'POST' ||
          requestedHeaders.some((header) => !['', 'authorization', 'content-type'].includes(header.trim()))) {
        return json({ error: 'forbidden-preflight' }, 403, { Vary: headers.Vary });
      }
      return new Response(null, { status: 204, headers: { ...headers, 'Access-Control-Max-Age': '300' } });
    }
    let response: Response;
    try {
      if (request.method !== 'POST') throw new HttpFault(405, 'method-not-allowed');
      response = await handleRemote(request, requesting);
    } catch (error) {
      response = errorResponse(error);
    }
    for (const [name, value] of Object.entries(headers)) response.headers.set(name, value);
    return response;
  }
  return { local, remote };
}
