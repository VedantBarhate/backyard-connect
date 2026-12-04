import type { Delivery, Payload, SendResult, SessionError } from '@backyard-connect/core';
import { decodeFrame, encodeControl, encodePayload } from '@backyard-connect/core/frames';
import { RELAY_BATCH, RELAY_MAX_PAYLOAD_BYTES, RELAY_QUEUE } from './wire.js';
import type { RelayReply, RelayRequest } from './wire.js';

const FIRST_PEER_TIMEOUT_MS = 15_000;

export class BrowserRelay {
  readonly maxPayloadBytes: number;
  private readonly started = performance.now();
  private readonly queue: { sequence: number; frame: string; size: number }[] = [];
  private buffered = 0;
  private sent = 0;
  private cursor = 0;
  private pingId = 0;
  private pendingPing?: { id: number; at: number; timer: ReturnType<typeof setTimeout>; resolve(ms: number): void; reject(error: Error): void };
  private ready = false;
  private established = false;
  private ended = false;

  constructor(
    maxPayloadBytes: number | undefined,
    private readonly bufferLimit: number | undefined,
    private readonly message: (payload: Payload) => void,
    private readonly problem: (error: SessionError) => void,
  ) {
    this.maxPayloadBytes = Math.min(RELAY_MAX_PAYLOAD_BYTES, maxPayloadBytes ?? RELAY_MAX_PAYLOAD_BYTES);
  }

  get active() { return !this.ended; }
  get busy() { return this.queue.length > 0; }

  send(payload: Payload, delivery: Delivery = 'reliable'): SendResult {
    if (!this.ready || this.ended) return { ok: false, reason: 'not-connected' };
    if (delivery !== 'reliable') return { ok: false, reason: 'unsupported-delivery' };
    const result = encodePayload(payload, this.maxPayloadBytes);
    if ('reason' in result) return { ok: false, reason: result.reason };
    return this.enqueue(result.bytes);
  }

  async ping(timeoutMs = 5000): Promise<number> {
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs <= 0 || timeoutMs > 30_000) throw new Error('Invalid ping timeout');
    if (!this.ready || this.ended) throw new Error('Relay is not connected');
    if (this.pendingPing) throw new Error('A ping is already pending');
    const id = this.pingId = (this.pingId + 1) >>> 0;
    const result = this.enqueue(encodeControl('ping', id));
    if (!result.ok) throw new Error('Could not send ping: ' + result.reason);
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.rejectPing('Ping timed out'), timeoutMs);
      this.pendingPing = { id, timer, resolve, reject, at: performance.now() };
    });
  }

  request(): RelayRequest | undefined {
    if (this.ended) return;
    const batch = this.queue.slice(0, RELAY_BATCH);
    return { cursor: this.cursor, firstSequence: batch[0]?.sequence ?? this.sent + 1, frames: batch.map(({ frame }) => frame) };
  }

  updateFromReply(reply: RelayReply | undefined, transition: (state: 'connecting' | 'connected' | 'disconnected' | 'failed') => void) {
    if (this.ended) return;
    if (!reply || reply.status === 'expired') {
      this.fail(!reply ? 'relay-unavailable' : 'relay-queue-expired', transition);
      return;
    }
    if (reply.accepted > this.sent || (reply.frames.length > 0 && reply.firstSequence !== this.cursor + 1)) {
      this.fail('relay-out-of-sync', transition);
      return;
    }
    while (this.queue[0] && this.queue[0].sequence <= reply.accepted) {
      this.buffered -= this.queue[0].size;
      this.queue.shift();
    }
    this.ready = reply.peerReady;
    if (this.ready) {
      this.established = true;
      transition('connected');
    } else {
      this.rejectPing('Relay peer disconnected during ping');
      if (!this.established && performance.now() - this.started >= FIRST_PEER_TIMEOUT_MS) {
        this.fail('relay-peer-unavailable', transition);
        return;
      }
      transition(this.established ? 'disconnected' : 'connecting');
    }
    for (const data of reply.frames) {
      if (this.ended) break;
      this.cursor++;
      this.receive(data);
    }
  }

  interrupt(): boolean {
    this.ready = false;
    this.rejectPing('Relay interrupted during ping');
    return this.established;
  }

  stop() {
    this.ended = true;
    this.queue.length = 0;
    this.buffered = 0;
    this.rejectPing('Relay closed during ping');
  }

  private enqueue(bytes: Uint8Array): SendResult {
    if (this.queue.length >= RELAY_QUEUE || this.buffered + bytes.byteLength > (this.bufferLimit ?? Infinity)) {
      return { ok: false, reason: 'backpressure' };
    }
    const frame = btoa(String.fromCharCode(...bytes));
    this.queue.push({ sequence: ++this.sent, frame, size: bytes.byteLength });
    this.buffered += bytes.byteLength;
    return { ok: true };
  }

  private receive(data: string) {
    try {
      const bytes = Uint8Array.from(atob(data), (character) => character.charCodeAt(0));
      const frame = decodeFrame(bytes.buffer, this.maxPayloadBytes);
      if (frame.kind === 'payload') this.message(frame.payload);
      if (frame.kind === 'ping') this.enqueue(encodeControl('pong', frame.id));
      if (frame.kind === 'pong' && this.pendingPing?.id === frame.id) {
        const { at, timer, resolve } = this.pendingPing;
        delete this.pendingPing;
        clearTimeout(timer);
        resolve(performance.now() - at);
      }
    } catch {
      this.problem({ code: 'protocol', message: 'Rejected a malformed or oversized relay frame' });
    }
  }

  private fail(message: string, transition: (state: 'failed') => void) {
    this.stop();
    transition('failed');
    this.problem({ code: 'transport', message });
  }

  private rejectPing(message: string) {
    if (!this.pendingPing) return;
    const { timer, reject } = this.pendingPing;
    delete this.pendingPing;
    clearTimeout(timer);
    reject(new Error(message));
  }
}
