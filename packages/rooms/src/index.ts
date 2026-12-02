import { createPeer } from '@backyard-connect/core';
import type {
  ConnectedSession, ConnectionState, Delivery, IcePath, Payload, PeerOptions, PeerSession, SendResult,
  SessionError, SignalingTransport, Unsubscribe,
} from '@backyard-connect/core';
import type { SignalMessage } from '@backyard-connect/protocol';
import type { GuestAccess, Invite, RoomSnapshot, RoomView, SyncReply } from './wire.js';

export type { GuestAccess, Invite, RoomView };

export class RoomsError extends Error {
  constructor(readonly code: string, readonly status: number, readonly retryAfterMs?: number) {
    super(code);
    this.name = 'RoomsError';
  }
}

export interface RoomsOptions {
  endpoint?: string;
  peer?: Omit<PeerOptions, 'signaling'>;
}

export interface RoomSession extends ConnectedSession {
  readonly room: RoomView;
  readonly seat: 'owner' | 'guest';
  onRoomChange(listener: (room: RoomView) => void): Unsubscribe;
  setReady(ready: boolean): Promise<void>;
  reconnect(): Promise<void>;
  leave(): Promise<void>;
  ping(timeoutMs?: number): Promise<number>;
  getIcePath(): Promise<IcePath | undefined>;
}

type SessionRequest = <T>(body: Record<string, unknown>, signal?: AbortSignal) => Promise<T>;
type Listener<Args extends unknown[]> = (...args: Args) => void;

function report<Args extends unknown[]>(listeners: Set<Listener<Args>>, ...args: Args) {
  for (const listener of [...listeners]) {
    try { listener(...args); } catch (error) { queueMicrotask(() => { throw error; }); }
  }
}

function retryable(error: unknown): error is RoomsError {
  return error instanceof RoomsError && (error.status === 0 || error.status === 429 || error.status >= 500);
}

function backoff(delay: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(signal.reason); return; }
    const abort = () => { clearTimeout(timer); reject(signal.reason); };
    const timer = setTimeout(() => { signal.removeEventListener('abort', abort); resolve(); }, delay);
    signal.addEventListener('abort', abort, { once: true });
  });
}

function newProof(): string {
  const random = crypto.getRandomValues(new Uint8Array(32));
  return 'br1_' + btoa(String.fromCharCode(...random)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function createRoomsClient({ endpoint = '/api/rooms', peer: peerOptions = {} }: RoomsOptions = {}) {
  const api = new URL(endpoint, globalThis.location.href);
  if (api.origin !== globalThis.location.origin || api.username || api.password || api.search || api.hash) {
    throw new RoomsError('invalid-endpoint', 0);
  }
  let pendingJoin: { code: string; proof: string } | undefined;
  let joining = false;

  function caller(token?: string): SessionRequest {
    return async <T>(body: Record<string, unknown>, signal?: AbortSignal): Promise<T> => {
      let response: Response;
      const timeout = AbortSignal.timeout(8000);
      try {
        response = await fetch(api, {
          method: 'POST',
          credentials: 'same-origin',
          cache: 'no-store',
          redirect: 'error',
          headers: token
            ? { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }
            : { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
      } catch {
        throw new RoomsError('network-error', 0);
      }
      const data: unknown = await response.json().catch(() => undefined);
      if (!response.ok) {
        const code = data && typeof data === 'object' && 'error' in data && typeof data.error === 'string' ? data.error : 'request-failed';
        const retry = Number(response.headers.get('Retry-After'));
        throw new RoomsError(code, response.status, retry > 0 ? Math.min(retry, 60) * 1000 : undefined);
      }
      if (!data || typeof data !== 'object') throw new RoomsError('invalid-response', 502);
      return data as T;
    };
  }

  const owner = caller();
  const session = (access: RoomSnapshot, request: SessionRequest): RoomSession =>
    new BrowserRoom(access, request, peerOptions);

  async function resume(roomId: string, request: SessionRequest): Promise<RoomSession> {
    const current = await request<SyncReply>({ action: 'sync', roomId, generation: 0, cursor: 0 });
    const snapshot = current.room.guestPresent
      ? await request<RoomSnapshot>({ action: 'restart', roomId, generation: current.generation })
      : current;
    return session(snapshot, request);
  }

  return {
    login: (passphrase: string) => owner<{ expiresAtMs: number }>({ action: 'login', passphrase }),
    logout: () => owner<{ ok: boolean }>({ action: 'logout' }),
    renewInvitation: (roomId: string) => owner<Invite>({ action: 'renew', roomId }),
    async createRoom(): Promise<{ session: RoomSession; invitation: Invite }> {
      const data = await owner<RoomSnapshot & { invitation: Invite }>({ action: 'create' });
      return { session: session(data, owner), invitation: data.invitation };
    },
    async joinRoom(code: string): Promise<{ session: RoomSession; access: GuestAccess }> {
      const normalized = code.trim();
      if (joining) throw new RoomsError('join-in-progress', 409);
      if (pendingJoin?.code !== normalized) pendingJoin = { code: normalized, proof: newProof() };
      joining = true;
      try {
        const data = await owner<RoomSnapshot & { token: string }>({ action: 'join', ...pendingJoin });
        pendingJoin = undefined;
        return { session: session(data, caller(data.token)), access: { roomId: data.room.roomId, token: data.token } };
      } catch (error) {
        if (!retryable(error)) pendingJoin = undefined;
        throw error;
      } finally {
        joining = false;
      }
    },
    resumeOwner: (roomId: string) => resume(roomId, owner),
    resumeGuest: ({ roomId, token }: GuestAccess) => resume(roomId, caller(token)),
  };
}

class BrowserRoom implements RoomSession {
  private snapshot: RoomSnapshot;
  private peer: PeerSession | undefined;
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
  ) {
    this.snapshot = snapshot;
    this.apply(snapshot);
    this.schedule(0);
  }

  get room() { return { ...this.snapshot.room }; }
  get seat() { return this.snapshot.seat; }
  get state() { return this.stateValue; }
  get maxPayloadBytes() { return this.peer?.maxPayloadBytes ?? (this.options.maxPayloadBytes ?? 16 * 1024); }
  get deliveryModes(): ReadonlySet<Delivery> { return this.peer?.deliveryModes ?? new Set<Delivery>(); }

  onRoomChange(listener: Listener<[RoomView]>) { return this.subscribe(this.roomListeners, listener); }
  onStateChange(listener: Listener<[ConnectionState]>) { return this.subscribe(this.stateListeners, listener); }
  onMessage(listener: Listener<[Payload, Delivery]>) { return this.subscribe(this.messageListeners, listener); }
  onError(listener: Listener<[SessionError]>) { return this.subscribe(this.errorListeners, listener); }

  send(payload: Payload, delivery?: Delivery): SendResult {
    return this.peer?.send(payload, delivery) ?? { ok: false, reason: 'not-connected' };
  }
  async ping(timeoutMs?: number): Promise<number> {
    if (!this.peer) throw new RoomsError('not-connected', 409);
    return this.peer.ping(timeoutMs);
  }
  async getIcePath(): Promise<IcePath | undefined> { return this.peer?.getIcePath(); }

  setReady(ready: boolean): Promise<void> { return this.control({ action: 'ready', ready }); }
  reconnect(): Promise<void> { return this.control({ action: 'restart' }); }

  async leave(): Promise<void> {
    if (this.life.signal.aborted) return;
    try { await this.request({ action: 'leave', roomId: this.room.roomId }, this.life.signal); }
    catch (error) {
      if (!(error instanceof RoomsError) || (error.status !== 401 && error.status !== 404)) throw error;
    }
    this.disconnect();
  }

  disconnect(): void {
    if (this.life.signal.aborted) return;
    this.life.abort();
    clearTimeout(this.timer);
    this.stopPeer();
    this.transition('closed');
    this.roomListeners.clear();
    this.stateListeners.clear();
    this.messageListeners.clear();
    this.errorListeners.clear();
  }

  private async control(body: Record<string, unknown>) {
    if (this.life.signal.aborted) throw new RoomsError('room-closed', 409);
    const updated = await this.request<RoomSnapshot>({
      ...body, roomId: this.room.roomId, generation: this.snapshot.generation,
    }, this.life.signal);
    this.apply(updated);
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

  private apply(snapshot: RoomSnapshot, signalingExpired = false): boolean {
    if (this.life.signal.aborted || snapshot.generation < this.snapshot.generation) return false;
    const previous = this.snapshot;
    if (snapshot.generation !== previous.generation || !snapshot.room.guestPresent) {
      this.stopPeer();
      this.cursor = 0;
    }
    this.snapshot = snapshot;
    if (JSON.stringify(previous.room) !== JSON.stringify(snapshot.room)) report(this.roomListeners, this.room);
    if (this.life.signal.aborted) return false;
    if (!snapshot.room.guestPresent) {
      this.transition('connecting');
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
      const peer = createPeer({ ...this.options, signaling });
      this.peer = peer;
      peer.onMessage((payload, delivery) => { if (!signal.aborted) report(this.messageListeners, payload, delivery); });
      peer.onError((error) => { if (!signal.aborted) report(this.errorListeners, error); });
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
        if (signal.aborted || (error instanceof RoomsError && error.code === 'stale-generation')) return;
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
    try {
      const reply = await this.request<SyncReply>({
        action: 'sync', roomId: this.room.roomId, generation: this.snapshot.generation, cursor: this.cursor,
      }, this.life.signal);
      if (this.apply(reply, reply.signalingExpired)) {
        this.cursor = reply.nextCursor;
        for (const signal of reply.signals) this.receive?.(signal);
      }
      this.failureDelay = 250;
      const negotiating = this.peer && this.state === 'connecting';
      this.schedule(reply.signals.length >= 16 ? 50 : negotiating ? 250 : this.room.guestPresent ? 2000 : 1000);
    } catch (error) {
      if (this.life.signal.aborted) return;
      if (!retryable(error)) {
        report(this.errorListeners, { code: 'signaling', message: error instanceof RoomsError ? error.code : 'Rooms request failed' });
        this.disconnect();
      } else {
        this.schedule(error.retryAfterMs ?? this.failureDelay);
        this.failureDelay = Math.min(8000, this.failureDelay * 2);
      }
    }
  }
}
