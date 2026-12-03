import type { SignalMessage } from '@backyard-connect/protocol';
export type { SignalMessage };

export { createPeer, PeerError } from './peer.js';

export type Unsubscribe = () => void;
export type ConnectionState = 'connecting' | 'connected' | 'disconnected' | 'failed' | 'closed';
export type Delivery = 'reliable' | 'unreliable';
export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type Payload =
  | { kind: 'text'; value: string }
  | { kind: 'json'; value: JsonValue }
  | { kind: 'binary'; value: Uint8Array };

export type SendResult =
  | { ok: true }
  | { ok: false; reason: 'not-connected' | 'unsupported-delivery' | 'too-large' | 'invalid-payload' | 'backpressure' | 'transport-error' };

export interface SessionError {
  code: 'signaling' | 'transport' | 'protocol' | 'configuration';
  message: string;
}

export interface ConnectedSession {
  readonly state: ConnectionState;
  readonly maxPayloadBytes: number;
  readonly deliveryModes: ReadonlySet<Delivery>;
  /** Accepts a message into the local transport buffer. Does not acknowledge peer receipt. */
  send(payload: Payload, delivery?: Delivery): SendResult;
  onMessage(listener: (payload: Payload, delivery: Delivery) => void): Unsubscribe;
  onStateChange(listener: (state: ConnectionState) => void): Unsubscribe;
  onError(listener: (error: SessionError) => void): Unsubscribe;
  disconnect(): void;
}

/** Caller supplies delivery and authentication as appropriate for its signaling path. */
export interface SignalingTransport {
  send(message: SignalMessage): Promise<void>;
  subscribe(listener: (message: SignalMessage) => void): Unsubscribe;
}

export interface PeerOptions {
  signaling?: SignalingTransport;
  iceServers?: readonly RTCIceServer[];
  iceTransportPolicy?: RTCIceTransportPolicy;
  /** The initiating peer requests the optional unordered channel. */
  unreliable?: boolean;
  maxPayloadBytes?: number;
  maxBufferedBytes?: number;
  setupTimeoutMs?: number;
}

export interface IcePath {
  localCandidateType: RTCIceCandidateType;
  remoteCandidateType: RTCIceCandidateType;
}

export interface PeerSession extends ConnectedSession {
  /** Call on one peer only, after subscribing to outgoing signals or supplying an adapter. */
  start(): Promise<void>;
  /** Accepts a parsed or untrusted wire value and validates it before use. */
  acceptSignal(message: unknown): Promise<void>;
  onSignal(listener: (message: SignalMessage) => void): Unsubscribe;
  /** Measures round-trip time over the reliable data channel, in milliseconds. */
  ping(timeoutMs?: number): Promise<number>;
  /** Reports selected ICE candidate types when the browser exposes a pair. */
  getIcePath(): Promise<IcePath | undefined>;
}
