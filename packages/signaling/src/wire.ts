import { z } from 'zod';
import { signalMessageSchema } from '@backyard-connect/protocol';
import type { SignalMessage } from '@backyard-connect/protocol';

export const MAILBOX_LIMIT = 129;
export const RELAY_MAX_PAYLOAD_BYTES = 16 * 1024;
export const RELAY_BATCH = 4;
export const RELAY_QUEUE = 8;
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
  relayRequested?: boolean;
  relay?: RelayReply;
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
});
const relayFrame = z.string().min(4).max(Math.ceil((RELAY_MAX_PAYLOAD_BYTES + 1) / 3) * 4)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/).refine((value) =>
    value.length % 4 === 0 && value.length / 4 * 3 - (value.match(/=+$/)?.[0].length ?? 0) <= RELAY_MAX_PAYLOAD_BYTES + 1);
const relayFrames = z.array(relayFrame).max(RELAY_BATCH);
const sequence = generationSchema.min(1);
export const relayRequestSchema = z.strictObject({ cursor: generationSchema, firstSequence: sequence, frames: relayFrames });
const relayReplySchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('active'), peerReady: z.boolean(), accepted: generationSchema, firstSequence: sequence, frames: relayFrames }),
  z.object({ status: z.literal('expired') }),
]);
export type RelayRequest = z.infer<typeof relayRequestSchema>;
export type RelayReply = z.infer<typeof relayReplySchema>;

export const syncReplySchema = roomSnapshotSchema.extend({
  signals: z.array(signalMessageSchema).max(16),
  nextCursor: z.number().int().min(0).max(MAILBOX_LIMIT),
  signalingExpired: z.boolean(),
  relayRequested: z.boolean().optional(),
  relay: relayReplySchema.optional(),
});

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
