import { Buffer } from 'node:buffer';
import { createAtomicRecords } from '@backyard-connect/core/server';
import type { AtomicStore } from '@backyard-connect/core/server';
import type { SignalMessage } from '@backyard-connect/protocol';
import { MAILBOX_LIMIT } from './wire.js';
import type { RoomSnapshot } from './wire.js';

const TTL_MS = 120_000;
const MAX_BYTES = 384 * 1024;
const PAGE_SIZE = 16;
type Mailbox = { signals: SignalMessage[]; bytes: number };

function windowDeadline(snapshot: RoomSnapshot): number | null {
  const start = snapshot.generationStartedAtMs;
  return start === null ? null : Math.min(start + TTL_MS, snapshot.room.expiresAtMs);
}

export function roomMailboxes(store: AtomicStore, now: () => number) {
  const records = createAtomicRecords(store, now);
  function key(snapshot: RoomSnapshot, seat: RoomSnapshot['seat']): string {
    return ['rooms-signal', snapshot.room.roomId, snapshot.generation, seat].join(':');
  }

  return {
    async publish(snapshot: RoomSnapshot, signal: SignalMessage): Promise<boolean> {
      const json = JSON.stringify(signal);
      const bytes = Buffer.byteLength(json, 'utf8');
      const deadline = windowDeadline(snapshot);
      if (deadline === null) return false;
      return records.update<Mailbox, boolean>(key(snapshot, snapshot.seat), (entry, at) => {
        const data = entry?.value ?? { signals: [], bytes: 0 };
        if (data.signals.some((previous) => JSON.stringify(previous) === json)) return { result: true };
        if (data.signals.length >= MAILBOX_LIMIT || data.bytes + bytes > MAX_BYTES || deadline <= at) {
          return { result: false };
        }
        return {
          result: true,
          next: {
            value: { signals: [...data.signals, signal], bytes: data.bytes + bytes },
            expiresAtMs: deadline,
          },
        };
      });
    },

    async read(snapshot: RoomSnapshot, after: number) {
      const deadline = windowDeadline(snapshot);
      if (deadline === null) return { signals: [], nextCursor: after, signalingExpired: false };
      const expired = { signals: [], nextCursor: after, signalingExpired: true };
      if (now() >= deadline) return expired;
      const remoteSeat = snapshot.seat === 'owner' ? 'guest' : 'owner';
      const remote = await records.read<Mailbox>(key(snapshot, remoteSeat));
      if (now() >= deadline) return expired;
      const signals = remote?.value.signals.slice(after, after + PAGE_SIZE) ?? [];
      return { signals, nextCursor: after + signals.length, signalingExpired: false };
    },
  };
}
