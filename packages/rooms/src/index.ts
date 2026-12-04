import type { PeerOptions } from '@backyard-connect/core';
import {
  createJsonCaller, createRoomSession, newProof, parseSnapshot, resumeRoomSession, retryable, SignalingError,
} from '@backyard-connect/signaling';
import type { GuestAccess, Invite, RoomSession, RoomSnapshot, RoomView } from '@backyard-connect/signaling';

export type { GuestAccess, Invite, RoomSession, RoomView };

export class RoomsError extends SignalingError {}

export interface RoomsOptions {
  endpoint?: string;
  /** Enable application-data fallback through the room host's HTTPS API. */
  httpsRelay?: boolean;
  peer?: Omit<PeerOptions, 'signaling'>;
}

export function createRoomsClient({ endpoint = '/api/rooms', peer: peerOptions = {}, httpsRelay = false }: RoomsOptions = {}) {
  const api = new URL(endpoint, globalThis.location.href);
  if (api.origin !== globalThis.location.origin || api.username || api.password || api.search || api.hash) {
    throw new RoomsError('invalid-endpoint', 0);
  }
  let pendingJoin: { code: string; proof: string } | undefined;
  let joining = false;

  const caller = (token?: string) => createJsonCaller(api, {
    ErrorClass: RoomsError, ...(token === undefined ? {} : { token }),
  });
  const owner = caller();

  return {
    login: (passphrase: string) => owner<{ expiresAtMs: number }>({ action: 'login', passphrase }),
    logout: () => owner<{ ok: boolean }>({ action: 'logout' }),
    renewInvitation: (roomId: string) => owner<Invite>({ action: 'renew', roomId }),
    async createRoom(): Promise<{ session: RoomSession; invitation: Invite }> {
      const data = await owner<RoomSnapshot & { invitation: Invite }>({ action: 'create' });
      return { session: createRoomSession(parseSnapshot(data, undefined, 'owner', RoomsError), owner, peerOptions, RoomsError, httpsRelay), invitation: data.invitation };
    },
    async joinRoom(code: string): Promise<{ session: RoomSession; access: GuestAccess }> {
      const normalized = code.trim();
      if (joining) throw new RoomsError('join-in-progress', 409);
      if (pendingJoin?.code !== normalized) pendingJoin = { code: normalized, proof: newProof() };
      joining = true;
      try {
        const data = await owner<RoomSnapshot & { token: string }>({ action: 'join', ...pendingJoin });
        pendingJoin = undefined;
        return { session: createRoomSession(parseSnapshot(data, undefined, 'guest', RoomsError), caller(data.token), peerOptions, RoomsError, httpsRelay), access: { roomId: data.room.roomId, token: data.token } };
      } catch (error) {
        if (!retryable(error)) pendingJoin = undefined;
        throw error;
      } finally {
        joining = false;
      }
    },
    resumeOwner: (roomId: string) => resumeRoomSession(roomId, 'owner', owner, peerOptions, RoomsError, httpsRelay),
    resumeGuest: ({ roomId, token }: GuestAccess) => resumeRoomSession(roomId, 'guest', caller(token), peerOptions, RoomsError, httpsRelay),
  };
}
