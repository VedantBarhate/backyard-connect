import { describe, expect, it } from 'vitest';
import { decodeFrame, encodeControl, encodePayload } from '../packages/core/src/frames.js';
import type { Payload } from '@backyard-connect/core';

function roundTrip(payload: Payload, limit = 1024) {
  const frame = encodePayload(payload, limit);
  if (!('bytes' in frame)) throw new Error(frame.reason);
  return decodeFrame(frame.bytes.buffer, limit);
}

describe('Core data frames', () => {
  it('preserves text, JSON and only the visible slice of a binary view', () => {
    const text = { kind: 'text', value: '\ufeffhello 🌱' } as const;
    const object: Payload = { kind: 'json', value: { message: 'hello', values: [0, null, true] } };
    const view: Payload = { kind: 'binary', value: Uint8Array.of(7, 0, 255, 9).subarray(1, 3) };
    for (const payload of [text, object, view]) {
      expect(roundTrip(payload)).toEqual({ kind: 'payload', payload });
    }
  });

  it('enforces the UTF-8 payload limit without counting the frame header', () => {
    expect(roundTrip({ kind: 'text', value: '🌱' }, 4)).toEqual({ kind: 'payload', payload: { kind: 'text', value: '🌱' } });
    expect(encodePayload({ kind: 'text', value: '🌱' }, 3)).toEqual({ reason: 'too-large' });
    expect(encodePayload({ kind: 'binary', value: new Uint8Array(2) }, 1)).toEqual({ reason: 'too-large' });
    expect(encodePayload({ kind: 'json', value: ['xxxx', 'xxxx'] }, 8)).toEqual({ reason: 'too-large' });
  });

  it('rejects unsupported and cyclic JSON', () => {
    const cyclic: { loop?: never } = {};
    Object.defineProperty(cyclic, 'loop', { value: cyclic, enumerable: true });
    expect(encodePayload({ kind: 'json', value: [Infinity] }, 99)).toEqual({ reason: 'invalid-payload' });
    expect(encodePayload({ kind: 'json', value: cyclic }, 99)).toEqual({ reason: 'invalid-payload' });
  });

  it('rejects malformed data and control frames before delivering a payload', () => {
    expect(() => decodeFrame('text', 8)).toThrow();
    expect(() => decodeFrame(Uint8Array.of(99).buffer, 8)).toThrow();
    expect(() => decodeFrame(Uint8Array.of(1, 0xff).buffer, 8)).toThrow();
    expect(() => decodeFrame(Uint8Array.of(2, 0x7b).buffer, 8)).toThrow();
    expect(() => decodeFrame(Uint8Array.of(3, 10, 20).buffer, 1)).toThrow();
    expect(() => decodeFrame(Uint8Array.of(4).buffer, 8)).toThrow();
  });

  it('round-trips control IDs independently of the application payload limit', () => {
    for (const kind of ['ping', 'pong'] as const) {
      expect(decodeFrame(encodeControl(kind, 0x12345678).buffer, 1)).toEqual({ kind, id: 0x12345678 });
    }
  });
});
