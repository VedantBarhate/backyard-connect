import type { PeerOptions } from '@backyard-connect/core';
import { applicationCompatibilitySchema, compatibleApplication } from '@backyard-connect/protocol';
import type { ApplicationCompatibility } from '@backyard-connect/protocol';
import {
  createJsonCaller, createRoomSession, newProof, parseSnapshot, resumeRoomSession, retryable, roomIdSchema, SignalingError,
} from '@backyard-connect/signaling';
import type { Invite, RoomSession } from '@backyard-connect/signaling';
import { decodeSmartRoomCode, federationOrigin, guestTokenSchema } from './smart-code.js';

export { decodeSmartRoomCode, encodeSmartRoomCode } from './smart-code.js';
export type { SmartRoomCode } from './smart-code.js';
export type { RoomSession };

export class FederationError extends SignalingError {}

export interface FederationOptions {
  /** When supplied, invitations must point to one of these origins. */
  trustedOrigins?: readonly string[];
  allowLoopbackHttp?: boolean;
  /** Enable application-data fallback through the room creator's HTTPS API. */
  httpsRelay?: boolean;
  peer?: Omit<PeerOptions, 'signaling'>;
}

export interface FederatedGuestAccess {
  origin: string;
  roomId: string;
  token: string;
  compatibility: ApplicationCompatibility;
}

export function createFederationClient({ trustedOrigins, allowLoopbackHttp = false, peer = {}, httpsRelay = false }: FederationOptions = {}) {
  const ownOrigin = federationOrigin(globalThis.location.origin, allowLoopbackHttp);
  const trusted = trustedOrigins && new Set(trustedOrigins.map((value) => federationOrigin(value, allowLoopbackHttp)));
  const local = createJsonCaller(new URL('/api/federation', ownOrigin), { ErrorClass: FederationError });
  let pendingJoin: { code: string; proof: string } | undefined;
  let joining = false;

  function remote(origin: string, token?: string) {
    if (origin === ownOrigin || (trusted && !trusted.has(origin))) throw new FederationError('untrusted-origin', 403);
    return createJsonCaller(new URL('/api/federation/peer', origin), {
      credentials: 'omit', ErrorClass: FederationError, ...(token === undefined ? {} : { token }),
    });
  }

  async function authorize(): Promise<ApplicationCompatibility> {
    const result = await local<{ compatibility: unknown }>({ action: 'authorize' });
    const compatibility = applicationCompatibilitySchema.safeParse(result.compatibility);
    if (!compatibility.success) throw new FederationError('invalid-response', 502);
    return compatibility.data;
  }

  function parseCode(input: string) {
    try { return decodeSmartRoomCode(input, allowLoopbackHttp); }
    catch { throw new FederationError('invalid-invite', 400); }
  }

  return {
    login: (passphrase: string) => local<{ expiresAtMs: number }>({ action: 'login', passphrase }),
    logout: () => local<{ ok: boolean }>({ action: 'logout' }),
    renewInvitation: (roomId: string) => local<Invite>({ action: 'renew', roomId }),
    async createRoom(): Promise<{ session: RoomSession; invitation: Invite }> {
      const data = await local<{ invitation: Invite }>({ action: 'create' });
      const snapshot = parseSnapshot(data, undefined, 'owner', FederationError);
      return { session: createRoomSession(snapshot, local, peer, FederationError, httpsRelay), invitation: data.invitation };
    },
    async joinRoom(code: string): Promise<{ session: RoomSession; access: FederatedGuestAccess }> {
      if (joining) throw new FederationError('join-in-progress', 409);
      const invite = parseCode(code);
      const entry = remote(invite.origin);
      const normalized = code.trim();
      if (pendingJoin?.code !== normalized) pendingJoin = { code: normalized, proof: newProof() };
      joining = true;
      try {
        const compatibility = await authorize();
        if (!compatibleApplication(invite.compatibility, compatibility)) throw new FederationError('incompatible', 409);
        const data = await entry<{ token: unknown }>({
          action: 'join', roomId: invite.roomId, invite: invite.invite, proof: pendingJoin.proof, compatibility,
        });
        const snapshot = parseSnapshot(data, invite.roomId, 'guest', FederationError);
        const parsed = guestTokenSchema.safeParse(data.token);
        if (!parsed.success) throw new FederationError('invalid-response', 502);
        const access = { origin: invite.origin, roomId: invite.roomId, token: parsed.data, compatibility };
        pendingJoin = undefined;
        return { session: createRoomSession(snapshot, remote(access.origin, access.token), peer, FederationError, httpsRelay), access };
      } catch (error) {
        if (!retryable(error)) pendingJoin = undefined;
        throw error;
      } finally {
        joining = false;
      }
    },
    resumeOwner: (roomId: string) => resumeRoomSession(roomId, 'owner', local, peer, FederationError, httpsRelay),
    async resumeGuest({ origin, roomId, token, compatibility }: FederatedGuestAccess): Promise<RoomSession> {
      const parsed = applicationCompatibilitySchema.safeParse(compatibility);
      if (!roomIdSchema.safeParse(roomId).success || !guestTokenSchema.safeParse(token).success || !parsed.success) {
        throw new FederationError('invalid-guest-access', 400);
      }
      const request = remote(federationOrigin(origin, allowLoopbackHttp), token);
      if (!compatibleApplication(parsed.data, await authorize())) throw new FederationError('incompatible', 409);
      return resumeRoomSession(roomId, 'guest', request, peer, FederationError, httpsRelay);
    },
  };
}
