import type { JsonValue, Payload } from './index.js';

export const FRAME_OVERHEAD = 1;
export const CONTROL_BYTES = 5;
const enum Tag { Text = 1, Json, Binary, Ping, Pong }
const encoder = new TextEncoder();
const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

export type ApplicationFrame =
  | { bytes: Uint8Array<ArrayBuffer> }
  | { reason: 'invalid-payload' | 'too-large' };

export function encodePayload(payload: Payload, limit: number): ApplicationFrame {
  if (typeof payload !== 'object' || payload === null) return { reason: 'invalid-payload' };
  try {
    switch (payload.kind) {
      case 'text':
        if (typeof payload.value !== 'string') return { reason: 'invalid-payload' };
        if (payload.value.length > limit) return { reason: 'too-large' };
        return pack(Tag.Text, encoder.encode(payload.value), limit);
      case 'json': {
        // Bound the aggregate input processed by stringify before allocating the UTF-8 frame.
        let remaining = limit;
        const text = JSON.stringify(payload.value, function (key, value: unknown) {
          if (typeof value === 'number' && !Number.isFinite(value)) throw new TypeError();
          if (value !== null && !['string', 'boolean', 'number', 'object'].includes(typeof value)) {
            throw new TypeError();
          }
          remaining -= (Array.isArray(this) ? 0 : key.length) + (typeof value === 'string' ? value.length : 1);
          if (remaining < 0) throw new RangeError();
          return value;
        });
        return pack(Tag.Json, encoder.encode(text), limit);
      }
      case 'binary':
        if (!(payload.value instanceof Uint8Array)) return { reason: 'invalid-payload' };
        return pack(Tag.Binary, payload.value, limit);
      default:
        return { reason: 'invalid-payload' };
    }
  } catch (error) {
    return { reason: error instanceof RangeError ? 'too-large' : 'invalid-payload' };
  }
}

function pack(tag: Tag, data: Uint8Array, limit: number): ApplicationFrame {
  if (data.byteLength > limit) return { reason: 'too-large' };
  const bytes = new Uint8Array(data.byteLength + FRAME_OVERHEAD);
  bytes[0] = tag;
  bytes.set(data, FRAME_OVERHEAD);
  return { bytes };
}

export function encodeControl(kind: 'ping' | 'pong', id: number): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(CONTROL_BYTES);
  bytes[0] = kind === 'ping' ? Tag.Ping : Tag.Pong;
  new DataView(bytes.buffer).setUint32(FRAME_OVERHEAD, id);
  return bytes;
}

export type IncomingFrame =
  | { kind: 'payload'; payload: Payload }
  | { kind: 'ping'; id: number }
  | { kind: 'pong'; id: number };

export function decodeFrame(data: unknown, limit: number): IncomingFrame {
  if (!(data instanceof ArrayBuffer) || data.byteLength === 0) throw new Error('Invalid data frame');
  const [tag] = new Uint8Array(data, 0, 1);
  if (tag === Tag.Ping || tag === Tag.Pong) {
    if (data.byteLength !== CONTROL_BYTES) throw new Error('Invalid control frame');
    return { kind: tag === Tag.Ping ? 'ping' : 'pong', id: new DataView(data).getUint32(FRAME_OVERHEAD) };
  }
  if (data.byteLength > limit + FRAME_OVERHEAD) throw new Error('Incoming payload exceeds the byte limit');
  const body = new Uint8Array(data, FRAME_OVERHEAD);
  switch (tag) {
    case Tag.Binary:
      return { kind: 'payload', payload: { kind: 'binary', value: body } };
    case Tag.Text:
      return { kind: 'payload', payload: { kind: 'text', value: decoder.decode(body) } };
    case Tag.Json: {
      const value = JSON.parse(decoder.decode(body), (_key, value: unknown) => {
        if (typeof value === 'number' && !Number.isFinite(value)) throw new Error('Invalid JSON number');
        return value;
      }) as JsonValue;
      return { kind: 'payload', payload: { kind: 'json', value } };
    }
    default:
      throw new Error('Unrecognized data frame');
  }
}
