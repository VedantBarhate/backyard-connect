import type { ConnectedSession } from 'backyard-connect/core';
import { track } from './session.js';

interface RoomClient {
  login(passphrase: string): Promise<unknown>;
  createRoom(): Promise<{ session: ConnectedSession; invitation: { code: string } }>;
  joinRoom(code: string): Promise<{ session: ConnectedSession }>;
}

export function managed(client: RoomClient) {
  return {
    login: client.login,
    async create() {
      const { session, invitation } = await client.createRoom();
      return { connection: track(session), code: invitation.code };
    },
    async join(code: string) {
      const { session } = await client.joinRoom(code);
      return track(session);
    },
  };
}
