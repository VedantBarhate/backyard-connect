import { z } from 'zod';
import { signalMessageSchema } from '@backyard-connect/protocol';
import type { SignalMessage } from '@backyard-connect/protocol';

export const MAILBOX_LIMIT = 129;
export const REQUEST_LIMIT = 132 * 1024;
export const ROOM_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export interface RoomView {
  roomId: string;
  expiresAtMs: number;
  guestPresent: boolean;
  ownerReady: boolean;
  guestReady: boolean;
  allReady: boolean;
}

export interface RoomSnapshot {
  room: RoomView;
  seat: 'owner' | 'guest';
  generation: number;
  generationStartedAtMs: number | null;
  turnAvailable?: boolean | undefined;
}

export interface Invite {
  code: string;
  expiresAtMs: number;
}

export interface GuestAccess { roomId: string; token: string }

export interface SyncReply extends RoomSnapshot {
  signals: SignalMessage[];
  nextCursor: number;
  signalingExpired: boolean;
}

export const roomIdSchema = z.string().length(36).regex(ROOM_ID);
export const generationSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const roomView = z.object({
  roomId: roomIdSchema, expiresAtMs: generationSchema, guestPresent: z.boolean(),
  ownerReady: z.boolean(), guestReady: z.boolean(), allReady: z.boolean(),
});
export const roomSnapshotSchema = z.object({
  room: roomView, seat: z.enum(['owner', 'guest']), generation: generationSchema,
  generationStartedAtMs: generationSchema.nullable(),
  turnAvailable: z.boolean().optional(),
});
export const syncReplySchema = roomSnapshotSchema.extend({
  signals: z.array(signalMessageSchema).max(16),
  nextCursor: z.number().int().min(0).max(MAILBOX_LIMIT),
  signalingExpired: z.boolean(),
});

// Managed grants contain a UDP/TLS pair. Custom ICE remains a peer option.
export const MANAGED_TURN_UDP = 'turn:turn.cloudflare.com:3478?transport=udp';
export const MANAGED_TURN_TLS = 'turns:turn.cloudflare.com:443?transport=tcp';
export function turnixTlsUrl(udp: string): string | undefined {
  const match = /^turn:([a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.turnix\.io):3478\?transport=udp$/.exec(udp);
  if (match) return 'turns:' + match[1] + ':443?transport=tcp';
}

const cloudflareUrls = z.tuple([z.literal(MANAGED_TURN_UDP), z.literal(MANAGED_TURN_TLS)]);
const turnixUrls = z.tuple([z.string(), z.string()]).refine(([udp, tls]) => turnixTlsUrl(udp) === tls);
export const managedTurnSchema = z.object({
  iceServers: z.tuple([z.object({
    urls: z.union([cloudflareUrls, turnixUrls]),
    username: z.string().min(1).max(512),
    credential: z.string().min(1).max(512),
  })]),
});
export type ManagedTurn = z.infer<typeof managedTurnSchema>;

export class JsonBodyTooLarge extends Error {}

export async function readBoundedJson(body: ReadableStream<Uint8Array>, limit: number): Promise<unknown> {
  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let bytes = 0;
  let text = '';
  try {
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      bytes += part.value.byteLength;
      if (bytes > limit) throw new JsonBodyTooLarge();
      text += decoder.decode(part.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode()) as unknown;
  } catch (error) {
    void reader.cancel().catch(() => {});
    throw error;
  } finally {
    reader.releaseLock();
  }
}
