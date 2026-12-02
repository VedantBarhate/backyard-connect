import { describe, expect, it } from 'vitest';
import type { ConnectedSession, SignalingTransport } from '@backyard-connect/core';
import type { RoomAdmissionStore } from '@backyard-connect/core/server';
import { PROTOCOL_VERSION, SIGNAL_LIMITS, signalMessageSchema } from '@backyard-connect/protocol';

const offer = {
  version: PROTOCOL_VERSION,
  exchangeId: 'exchange_1',
  kind: 'description',
  role: 'offer',
  sdp: 'v=0\r\n',
};

describe('signaling contract', () => {
  it('accepts offers and an end-of-candidates marker', () => {
    expect(signalMessageSchema.parse(offer)).toEqual(offer);
    expect(signalMessageSchema.safeParse({
      version: PROTOCOL_VERSION,
      exchangeId: 'exchange_1',
      kind: 'candidate',
      candidate: null,
    }).success).toBe(true);
  });

  it('rejects incompatible versions, extra fields, and invalid identifiers', () => {
    expect(signalMessageSchema.safeParse({ ...offer, version: 2 }).success).toBe(false);
    expect(signalMessageSchema.safeParse({ ...offer, extra: true }).success).toBe(false);
    expect(signalMessageSchema.safeParse({ ...offer, exchangeId: '' }).success).toBe(false);
  });

  it('measures SDP size in UTF-8 bytes', () => {
    const boundary = 'é'.repeat(SIGNAL_LIMITS.sdpBytes / 2);
    expect(signalMessageSchema.safeParse({ ...offer, sdp: boundary }).success).toBe(true);
    expect(signalMessageSchema.safeParse({ ...offer, sdp: boundary + 'a' }).success).toBe(false);
  });

  it('checks candidate fields and size', () => {
    const candidate = { candidate: 'candidate:example', sdpMid: '0', sdpMLineIndex: 0, usernameFragment: null };
    const message = { version: PROTOCOL_VERSION, exchangeId: 'x', kind: 'candidate', candidate };
    expect(signalMessageSchema.safeParse(message).success).toBe(true);
    expect(signalMessageSchema.safeParse({ ...message, candidate: { ...candidate, sdpMLineIndex: -1 } }).success).toBe(false);
    expect(signalMessageSchema.safeParse({
      ...message,
      candidate: { ...candidate, candidate: 'x'.repeat(SIGNAL_LIMITS.candidateBytes + 1) },
    }).success).toBe(false);
  });

  it('can implement the public contracts using exported types', async () => {
    const transport: SignalingTransport = {
      send: async (message) => { expect(message.kind).toBe('description'); },
      subscribe: () => () => {},
    };
    const store: RoomAdmissionStore = {
      reserveGuest: async () => ({ status: 'invalid-or-expired' }),
    };
    const send: ConnectedSession['send'] = () => ({ ok: false, reason: 'not-connected' });
    await transport.send(signalMessageSchema.parse(offer));
    await expect(store.reserveGuest({ roomId: 'test', invitationDigest: 'test', retryProofDigest: 'test' }))
      .resolves.toEqual({ status: 'invalid-or-expired' });
    expect(send({ kind: 'text', value: 'test' })).toEqual({ ok: false, reason: 'not-connected' });
  });
});
