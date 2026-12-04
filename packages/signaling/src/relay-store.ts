import { createAtomicRecords } from '@backyard-connect/core/server';
import type { AtomicStore } from '@backyard-connect/core/server';
import { RELAY_BATCH, RELAY_QUEUE } from './wire.js';
import type { RelayReply, RelayRequest, RoomSnapshot } from './wire.js';

const PRESENCE_MS = 15_000;
const HEARTBEAT_MS = 4_000;
const FRAME_LIFETIME_MS = 30_000;

interface Direction {
  seen: number | null;
  sent: number;
  acknowledged: number;
  frames: { data: string; deadline: number }[];
}

interface RelayRecord {
  owner: Direction;
  guest: Direction;
  expired?: boolean;
}

function direction(): Direction {
  return { seen: null, sent: 0, acknowledged: 0, frames: [] };
}

export function roomRelays(store: AtomicStore, now: () => number) {
  const records = createAtomicRecords(store, now);
  const key = (snapshot: RoomSnapshot) => ['rooms-relay', snapshot.room.roomId, snapshot.generation].join(':');

  return {
    async requested(snapshot: RoomSnapshot): Promise<boolean> {
      return Boolean(await records.read<RelayRecord>(key(snapshot)));
    },

    async exchange(snapshot: RoomSnapshot, input: RelayRequest): Promise<RelayReply | undefined> {
      if (snapshot.generationStartedAtMs === null) return;
      return records.update<RelayRecord, RelayReply | undefined>(key(snapshot), (entry, at) => {
        if (snapshot.room.expiresAtMs <= at) return { result: undefined };
        const room = entry?.value ?? { owner: direction(), guest: direction() };
        const local = room[snapshot.seat];
        const remote = room[snapshot.seat === 'owner' ? 'guest' : 'owner'];
        if (input.cursor > remote.sent || (input.frames.length > 0 && input.firstSequence > local.sent + 1)) {
          return { result: undefined };
        }
        const save = (result: RelayReply) => ({ result, next: { value: room, expiresAtMs: snapshot.room.expiresAtMs } });
        const expired: RelayReply = { status: 'expired' };
        if (room.expired) return { result: expired };
        const acknowledged = Math.max(remote.acknowledged, input.cursor);
        const delivered = acknowledged - remote.acknowledged;
        const unread = remote.frames.slice(delivered);
        if ((unread[0]?.deadline ?? Infinity) <= at || (local.frames[0]?.deadline ?? Infinity) <= at) {
          room.expired = true;
          room.owner.frames = [];
          room.guest.frames = [];
          return save(expired);
        }

        // A timed-out HTTP request may already have committed. Only append the unseen suffix.
        const fresh = input.frames.slice(Math.max(0, local.sent + 1 - input.firstSequence), input.frames.length);
        const added = fresh.slice(0, RELAY_QUEUE - local.frames.length);
        const heartbeat = local.seen === null || at - local.seen >= HEARTBEAT_MS;
        if (heartbeat) local.seen = at;
        local.sent += added.length;
        local.frames.push(...added.map((data) => ({ data, deadline: at + FRAME_LIFETIME_MS })));
        remote.acknowledged = acknowledged;
        remote.frames = unread;
        const result: RelayReply = {
          status: 'active',
          peerReady: remote.seen !== null && at - remote.seen < PRESENCE_MS,
          accepted: local.sent,
          firstSequence: acknowledged + 1,
          frames: unread.slice(0, RELAY_BATCH).map(({ data }) => data),
        };
        return heartbeat || added.length > 0 || delivered > 0 ? save(result) : { result };
      });
    },
  };
}
