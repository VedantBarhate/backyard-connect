import { z } from 'zod';

export const PROTOCOL_VERSION = 1;
export const SIGNAL_LIMITS = {
  sdpBytes: 64 * 1024,
  candidateBytes: 4096,
  identifierLength: 128,
} as const;

const encoder = new TextEncoder();

function boundedUtf8(maxBytes: number) {
  return z.string().max(maxBytes).refine((value) => encoder.encode(value).length <= maxBytes, {
    error: 'Text exceeds the UTF-8 byte limit',
  });
}

const header = {
  version: z.literal(PROTOCOL_VERSION),
  exchangeId: z.string().min(1).max(SIGNAL_LIMITS.identifierLength).regex(/^[A-Za-z0-9_-]+$/),
};

export const signalMessageSchema = z.discriminatedUnion('kind', [
  z.strictObject({
    ...header,
    kind: z.literal('description'),
    role: z.enum(['offer', 'answer']),
    sdp: boundedUtf8(SIGNAL_LIMITS.sdpBytes),
  }),
  z.strictObject({
    ...header,
    kind: z.literal('candidate'),
    candidate: z.strictObject({
      candidate: boundedUtf8(SIGNAL_LIMITS.candidateBytes),
      sdpMid: boundedUtf8(SIGNAL_LIMITS.identifierLength).nullable(),
      sdpMLineIndex: z.number().int().min(0).max(65535).nullable(),
      usernameFragment: boundedUtf8(SIGNAL_LIMITS.identifierLength).nullable(),
    }).nullable(),
  }),
]);

export type SignalMessage = z.infer<typeof signalMessageSchema>;

export const applicationCompatibilitySchema = z.strictObject({
  protocolVersion: z.number().int().min(1).max(65535),
  appId: z.string().min(1).max(128).regex(/^[A-Za-z0-9][A-Za-z0-9._-]*(?![\s\S])/),
  appVersion: z.string().min(1).max(64).regex(/^[A-Za-z0-9][A-Za-z0-9._+-]*(?![\s\S])/),
});
export type ApplicationCompatibility = z.infer<typeof applicationCompatibilitySchema>;

export function compatibleApplication(expected: ApplicationCompatibility, actual: ApplicationCompatibility): boolean {
  return expected.protocolVersion === actual.protocolVersion && expected.appId === actual.appId && expected.appVersion === actual.appVersion;
}
