import { createPeer } from '@backyard-connect/core';
import type {
  ConnectedSession, ConnectionState, Delivery, IcePath, Payload, PeerOptions, PeerSession, SendResult,
  SessionError, SignalingTransport, Unsubscribe,
} from '@backyard-connect/core';
import type { SignalMessage } from '@backyard-connect/protocol';
import { BrowserRelay } from './relay-client.js';
import { readBoundedJson, roomSnapshotSchema, syncReplySchema } from './wire.js';
import type { RoomSnapshot, RoomView } from './wire.js';

export * from './wire.js';

export class SignalingError extends Error {
  constructor(readonly code: string, readonly status: number, readonly retryAfterMs?: number) {
    super(code);
    this.name = new.target.name;
  }
}

export interface RoomSession extends ConnectedSession {
  readonly room: RoomView;
  readonly seat: 'owner' | 'guest';
  readonly transport?: 'webrtc' | 'https-relay' | undefined;
  onRoomChange(listener: (room: RoomView) => void): Unsubscribe;
  setReady(ready: boolean): Promise<void>;
  reconnect(): Promise<void>;
  leave(): Promise<void>;
  ping(timeoutMs?: number): Promise<number>;
  getIcePath(): Promise<IcePath | undefined>;
}

export type SessionRequest = <T>(body: Record<string, unknown>, signal?: AbortSignal) => Promise<T>;
type Listener<Args extends unknown[]> = (...args: Args) => void;

function report<Args extends unknown[]>(listeners: Set<Listener<Args>>, ...args: Args) {
  for (const listener of [...listeners]) {
    try { listener(...args); } catch (error) { queueMicrotask(() => { throw error; }); }
  }
}

export function retryable(error: unknown): error is SignalingError {
  return error instanceof SignalingError && (error.status === 0 || error.status === 429 || error.status >= 500);
}

function backoff(delay: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, delay);
    signal.addEventListener('abort', abort, { once: true });
  });
}

export function newProof(): string {
  const random = crypto.getRandomValues(new Uint8Array(32));
  return 'br1_' + btoa(String.fromCharCode(...random)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

type ErrorType = typeof SignalingError;

export function createJsonCaller(
  api: URL,
  { token, credentials = 'same-origin', ErrorClass = SignalingError }: {
    token?: string; credentials?: RequestCredentials; ErrorClass?: ErrorType;
  } = {},
): SessionRequest {
  return async <T>(body: Record<string, unknown>, signal?: AbortSignal): Promise<T> => {
    let response: Response;
    const timeout = AbortSignal.timeout(8000);
    try {
      response = await fetch(api, {
        method: 'POST',
        credentials,
        cache: 'no-store',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        headers: token
          ? { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }
          : { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      });
    } catch {
      throw new ErrorClass('network-error', 0);
    }
    // A peer's origin can return arbitrary content even when the request uses HTTPS.
    const data = response.body ? await readBoundedJson(response.body, 512 * 1024).catch(() => undefined) : undefined;
    if (!response.ok) {
      const code = data && typeof data === 'object' && 'error' in data && typeof data.error === 'string' ? data.error : 'request-failed';
      const retry = Number(response.headers.get('Retry-After'));
      throw new ErrorClass(code, response.status, retry > 0 ? Math.min(retry, 60) * 1000 : undefined);
    }
    if (!data || typeof data !== 'object') throw new ErrorClass('invalid-response', 502);
    return data as T;
  };
}

export function parseSnapshot(input: unknown, roomId: string | undefined, seat: RoomSnapshot['seat'], ErrorClass = SignalingError): RoomSnapshot {
  const parsed = roomSnapshotSchema.safeParse(input);
  if (!parsed.success || parsed.data.seat !== seat || (roomId !== undefined && parsed.data.room.roomId !== roomId)) {
    throw new ErrorClass('invalid-response', 502);
  }
  return parsed.data;
}

export function createRoomSession(
  snapshot: RoomSnapshot, request: SessionRequest, peer: Omit<PeerOptions, 'signaling'>, ErrorClass = SignalingError,
  httpsRelay = false,
): RoomSession {
  return new BrowserRoom(snapshot, request, peer, ErrorClass, httpsRelay && peer.iceTransportPolicy !== 'relay');
}

export async function resumeRoomSession(
  roomId: string, seat: RoomSnapshot['seat'], request: SessionRequest,
  peer: Omit<PeerOptions, 'signaling'>, ErrorClass = SignalingError, httpsRelay = false,
): Promise<RoomSession> {
  const current = parseSnapshot(await request({ action: 'sync', roomId, generation: 0, cursor: 0 }), roomId, seat, ErrorClass);
  const snapshot = current.room.guestPresent
    ? parseSnapshot(await request({ action: 'restart', roomId, generation: current.generation }), roomId, seat, ErrorClass)
    : current;
  return createRoomSession(snapshot, request, peer, ErrorClass, httpsRelay);
}

class BrowserRoom implements RoomSession {
  private snapshot: RoomSnapshot;
  private peer: PeerSession | undefined;
  private relay: BrowserRelay | undefined;
  private stateValue: ConnectionState = 'connecting';
  private wire: AbortController | undefined;
  private receive: ((message: SignalMessage) => void) | undefined;
  private readonly life = new AbortController();
  private readonly roomListeners = new Set<Listener<[RoomView]>>();
  private readonly stateListeners = new Set<Listener<[ConnectionState]>>();
  private readonly messageListeners = new Set<Listener<[Payload, Delivery]>>();
  private readonly errorListeners = new Set<Listener<[SessionError]>>();
  private timer: ReturnType<typeof setTimeout> | undefined;
  private failureDelay = 250;
  private cursor = 0;
  private established = false;
  private expiredGeneration: number | undefined;

  constructor(
    snapshot: RoomSnapshot,
    private readonly request: SessionRequest,
    private readonly options: Omit<PeerOptions, 'signaling'>,
    private readonly ErrorClass: ErrorType,
    private readonly httpsRelay: boolean,
  ) {
    this.snapshot = snapshot;
    this.apply(snapshot);
    this.schedule(0);
  }

  get room() { return { ...this.snapshot.room }; }
  get seat() { return this.snapshot.seat; }
  get state() { return this.stateValue; }
  get transport() { return this.relay ? 'https-relay' as const : this.peer ? 'webrtc' as const : undefined; }
  get maxPayloadBytes() { return this.relay?.maxPayloadBytes ?? this.peer?.maxPayloadBytes ?? (this.options.maxPayloadBytes ?? 16 * 1024); }
  get deliveryModes(): ReadonlySet<Delivery> {
    if (this.relay && this.state === 'connected') return new Set<Delivery>(['reliable']);
    return this.peer?.deliveryModes ?? new Set<Delivery>();
  }

  onRoomChange(listener: Listener<[RoomView]>) { return this.subscribe(this.roomListeners, listener); }
  onStateChange(listener: Listener<[ConnectionState]>) { return this.subscribe(this.stateListeners, listener); }
  onMessage(listener: Listener<[Payload, Delivery]>) { return this.subscribe(this.messageListeners, listener); }
  onError(listener: Listener<[SessionError]>) { return this.subscribe(this.errorListeners, listener); }

  send(payload: Payload, delivery?: Delivery): SendResult {
    return this.relay?.send(payload, delivery) ?? this.peer?.send(payload, delivery) ?? { ok: false, reason: 'not-connected' };
  }
  async ping(timeoutMs?: number): Promise<number> {
    if (this.relay) return this.relay.ping(timeoutMs);
    if (!this.peer) throw new this.ErrorClass('not-connected', 409);
    return this.peer.ping(timeoutMs);
  }
  async getIcePath(): Promise<IcePath | undefined> { return this.peer?.getIcePath(); }

  setReady(ready: boolean): Promise<void> { return this.control({ action: 'ready', ready }); }
  reconnect(): Promise<void> { return this.control({ action: 'restart' }); }

  async leave(): Promise<void> {
    if (this.life.signal.aborted) return;
    try { await this.request({ action: 'leave', roomId: this.room.roomId }, this.life.signal); }
    catch (error) {
      if (!(error instanceof SignalingError) || (error.status !== 401 && error.status !== 404)) throw error;
    }
    this.disconnect();
  }

  disconnect(): void {
    if (this.life.signal.aborted) return;
    this.life.abort();
    clearTimeout(this.timer);
    this.stopTransport();
    this.transition('closed');
    this.roomListeners.clear();
    this.stateListeners.clear();
    this.messageListeners.clear();
    this.errorListeners.clear();
  }

  private async control(body: Record<string, unknown>) {
    if (this.life.signal.aborted) throw new this.ErrorClass('room-closed', 409);
    const raw = await this.request<unknown>({
      ...body, roomId: this.room.roomId, generation: this.snapshot.generation,
    }, this.life.signal);
    this.apply(parseSnapshot(raw, this.room.roomId, this.seat, this.ErrorClass));
  }

  private subscribe<Args extends unknown[]>(listeners: Set<Listener<Args>>, listener: Listener<Args>): Unsubscribe {
    if (!this.life.signal.aborted) listeners.add(listener);
    return () => { listeners.delete(listener); };
  }

  private transition(state: ConnectionState) {
    if (this.stateValue === state) return;
    this.stateValue = state;
    report(this.stateListeners, state);
  }

  private stopPeer() {
    this.wire?.abort();
    this.wire = undefined;
    this.receive = undefined;
    const current = this.peer;
    this.peer = undefined;
    this.established = false;
    current?.disconnect();
  }

  private stopTransport() {
    this.relay?.stop();
    this.relay = undefined;
    this.stopPeer();
  }

  private startRelay() {
    if (this.relay || this.life.signal.aborted || !this.snapshot.room.guestPresent) return;
    this.stopPeer();
    this.relay = new BrowserRelay(
      this.options.maxPayloadBytes,
      this.options.maxBufferedBytes,
      (payload) => report(this.messageListeners, payload, 'reliable'),
      (error) => report(this.errorListeners, error),
    );
    this.transition('connecting');
  }

  private apply(snapshot: RoomSnapshot, signalingExpired = false, relayRequested = false): boolean {
    if (this.life.signal.aborted || snapshot.generation < this.snapshot.generation) return false;
    const previous = this.snapshot;
    if (snapshot.generation !== previous.generation || !snapshot.room.guestPresent) {
      this.stopTransport();
      this.cursor = 0;
    }
    this.snapshot = snapshot;
    if (JSON.stringify(previous.room) !== JSON.stringify(snapshot.room)) report(this.roomListeners, this.room);
    if (this.life.signal.aborted) return false;
    if (!snapshot.room.guestPresent) {
      this.transition('connecting');
    } else if (this.httpsRelay && (relayRequested || this.relay)) {
      this.startRelay();
    } else if (signalingExpired && !this.established) {
      if (this.expiredGeneration !== snapshot.generation) {
        this.expiredGeneration = snapshot.generation;
        this.stopPeer();
        this.transition('failed');
        report(this.errorListeners, { code: 'signaling', message: 'signaling-window-expired' });
      }
    } else if (!this.wire && this.expiredGeneration !== snapshot.generation && snapshot.generationStartedAtMs !== null) {
      this.attach(snapshot.generation);
    }
    return true;
  }

  private attach(generation: number) {
    const wire = new AbortController();
    this.wire = wire;
    const { signal } = wire;
    const signaling: SignalingTransport = {
      subscribe: (listener) => {
        this.receive = listener;
        return () => { if (this.receive === listener) this.receive = undefined; };
      },
      send: (message) => this.publish(generation, message, signal),
    };
    try {
      const peer = createPeer({ ...(this.httpsRelay ? { setupTimeoutMs: 20_000 } : {}), ...this.options, signaling });
      this.peer = peer;
      peer.onMessage((payload, delivery) => { if (!signal.aborted) report(this.messageListeners, payload, delivery); });
      peer.onError((error) => {
        if (signal.aborted) return;
        if (this.httpsRelay && error.code === 'transport' && peer.state === 'failed') this.startRelay();
        else report(this.errorListeners, error);
      });
      peer.onStateChange((state) => {
        if (signal.aborted) return;
        if (state === 'connected') this.established = true;
        this.transition(state === 'closed' ? 'disconnected' : state);
      });
      this.transition('connecting');
      if (this.seat === 'owner') void peer.start().catch(() => {});
    } catch {
      this.transition('failed');
      report(this.errorListeners, { code: 'configuration', message: 'Could not initialize WebRTC for Rooms' });
    }
  }

  private async publish(generation: number, message: SignalMessage, signal: AbortSignal) {
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.request<void>({ action: 'signal', roomId: this.room.roomId, generation, message }, signal);
      } catch (error) {
        if (signal.aborted || (error instanceof SignalingError && error.code === 'stale-generation')) return;
        if (!retryable(error) || attempt === 2 || (error.retryAfterMs ?? 0) > 2000) throw error;
        await backoff(error.retryAfterMs ?? 200 * 2 ** attempt, signal);
      }
    }
  }

  private schedule(delay: number) {
    if (!this.life.signal.aborted) {
      const remaining = Math.max(0, this.snapshot.room.expiresAtMs - Date.now());
      this.timer = setTimeout(() => { void this.poll(); }, Math.min(delay, remaining));
    }
  }

  private async poll() {
    if (this.life.signal.aborted) return;
    if (Date.now() >= this.snapshot.room.expiresAtMs) {
      report(this.errorListeners, { code: 'signaling', message: 'room-expired' });
      this.disconnect();
      return;
    }
    const relay = this.relay;
    const outgoing = relay?.request();
    try {
      const raw = await this.request<unknown>({
        action: 'sync', roomId: this.room.roomId, generation: this.snapshot.generation, cursor: this.cursor,
        ...(outgoing ? { relay: outgoing } : {}),
      }, this.life.signal);
      const parsed = syncReplySchema.safeParse(raw);
      if (!parsed.success || parsed.data.room.roomId !== this.room.roomId || parsed.data.seat !== this.seat) {
        throw new this.ErrorClass('invalid-response', 502);
      }
      const reply = parsed.data;
      if (this.apply(reply, reply.signalingExpired, reply.relayRequested)) {
        this.cursor = reply.nextCursor;
        for (const signal of reply.signals) this.receive?.(signal);
        if (outgoing && relay === this.relay) relay?.updateFromReply(reply.relay, (state) => this.transition(state));
      }
      this.failureDelay = 250;
      if (this.relay?.active) {
        const exchanged = (outgoing?.frames.length ?? 0) > 0 || (reply.relay?.status === 'active' && reply.relay.frames.length > 0);
        this.schedule(this.relay.busy || exchanged ? 500 : 1000);
      } else {
        const negotiating = this.peer && this.state === 'connecting';
        this.schedule(reply.signals.length >= 16 ? 50 : negotiating ? 250 : this.room.guestPresent ? 2000 : 1000);
      }
    } catch (error) {
      if (this.life.signal.aborted) return;
      if (outgoing && relay === this.relay && error instanceof SignalingError && [400, 409].includes(error.status)) {
        relay?.updateFromReply(undefined, (state) => this.transition(state));
        this.schedule(2000);
      } else if (!retryable(error)) {
        report(this.errorListeners, { code: 'signaling', message: error instanceof SignalingError ? error.code : 'Rooms request failed' });
        this.disconnect();
      } else {
        if (outgoing && relay === this.relay && relay?.interrupt()) this.transition('disconnected');
        this.schedule(error.retryAfterMs ?? this.failureDelay);
        this.failureDelay = Math.min(8000, this.failureDelay * 2);
      }
    }
  }
}
