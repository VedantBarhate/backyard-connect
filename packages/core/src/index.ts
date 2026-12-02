import type { SignalMessage } from '@backyard-connect/protocol';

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
  | { ok: false; reason: 'not-connected' | 'unsupported-delivery' | 'too-large' | 'invalid-payload' | 'backpressure' };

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

/** Caller supplies ordering, delivery, and authentication as appropriate for its signaling path. */
export interface SignalingTransport {
  send(message: SignalMessage): Promise<void>;
  subscribe(listener: (message: SignalMessage) => void): Unsubscribe;
}

export interface PeerOptions {
  signaling?: SignalingTransport;
  iceServers?: readonly RTCIceServer[];
  iceTransportPolicy?: RTCIceTransportPolicy;
  unreliable?: boolean;
}
