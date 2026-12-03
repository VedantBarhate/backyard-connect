import type { SignalMessage } from '@backyard-connect/protocol';
import type {
  ConnectionState, Delivery, IcePath, Payload, PeerOptions, PeerSession, SendResult, SessionError,
  SignalingTransport, Unsubscribe,
} from './index.js';
import { CONTROL_BYTES, decodeFrame, encodeControl, encodePayload, FRAME_OVERHEAD } from './frames.js';
import { Negotiation } from './negotiation.js';
import { PeerError } from './peer-error.js';

export { PeerError };

const CHANNELS = { reliable: 'backyard-v1-reliable', unreliable: 'backyard-v1-unreliable' } as const;
const MAX_OUTBOX = 128;
const CLOSE_GRACE_MS = 1000;
type PendingPing = {
  id: number;
  started: number;
  timer: ReturnType<typeof setTimeout>;
  resolve: (rtt: number) => void;
  reject: (error: PeerError) => void;
};

export function createPeer(options: PeerOptions = {}): PeerSession {
  return new BrowserPeer(options);
}

function option(name: string, value: number, max: number): number {
  if (!Number.isSafeInteger(value) || value < 1 || value > max) {
    throw new PeerError('configuration', name + ' must be an integer from 1 to ' + max);
  }
  return value;
}

function invoke<Args extends unknown[]>(listeners: Set<(...args: Args) => void>, ...args: Args): void {
  for (const listener of [...listeners]) {
    try {
      listener(...args);
    } catch (error) {
      // Surface application callback errors independently of transport state and other listeners.
      queueMicrotask(() => { throw error; });
    }
  }
}

class BrowserPeer implements PeerSession {
  private currentState: ConnectionState = 'connecting';
  private readonly lifecycle = new AbortController();
  private readonly channels = new Map<Delivery, RTCDataChannel>();
  private readonly signalListeners = new Set<(message: SignalMessage) => void>();
  private readonly messageListeners = new Set<(payload: Payload, delivery: Delivery) => void>();
  private readonly stateListeners = new Set<(state: ConnectionState) => void>();
  private readonly errorListeners = new Set<(error: SessionError) => void>();
  private readonly connection: RTCPeerConnection;
  private readonly negotiation: Negotiation;
  private readonly payloadLimit: number;
  private readonly bufferLimit: number;
  private readonly setupTimeout: number;
  private readonly adapter: SignalingTransport | undefined;
  private unsubscribeAdapter?: Unsubscribe;
  private outbox: Promise<void> = Promise.resolve();
  private outgoing = 0;
  private setupTimer?: ReturnType<typeof setTimeout>;
  private pendingPing?: PendingPing;
  private pingId = 0;

  constructor(options: PeerOptions) {
    this.payloadLimit = option('maxPayloadBytes', options.maxPayloadBytes ?? 16 * 1024, 65_535);
    this.bufferLimit = option('maxBufferedBytes', options.maxBufferedBytes ?? 256 * 1024, 16 * 1024 * 1024);
    this.setupTimeout = option('setupTimeoutMs', options.setupTimeoutMs ?? 120_000, 600_000);
    this.adapter = options.signaling;
    try {
      this.connection = new RTCPeerConnection({
        iceServers: [...(options.iceServers ?? [])],
        iceTransportPolicy: options.iceTransportPolicy ?? 'all',
      });
    } catch {
      throw new PeerError('configuration', 'WebRTC is unavailable or the ICE configuration is invalid');
    }

    const { signal } = this.lifecycle;
    this.negotiation = new Negotiation(
      this.connection,
      () => this.beginSetup(),
      () => {
        this.attach('reliable', this.connection.createDataChannel(CHANNELS.reliable));
        if (options.unreliable) {
          this.attach('unreliable', this.connection.createDataChannel(CHANNELS.unreliable, { ordered: false, maxRetransmits: 0 }));
        }
      },
      (message) => this.emitSignal(message),
      (error, fatal) => fatal ? this.terminate('failed', error) : this.report(error),
      signal,
    );
    this.connection.addEventListener('connectionstatechange', () => this.updateState(), { signal });
    this.connection.addEventListener('datachannel', ({ channel }) => {
      const delivery = this.channelMode(channel);
      if (!delivery || this.channels.has(delivery)) {
        channel.close();
        this.report(new PeerError('protocol', 'Unexpected data channel'));
        return;
      }
      this.attach(delivery, channel);
    }, { signal });
    if (this.adapter) {
      try {
        this.unsubscribeAdapter = this.adapter.subscribe((message) => {
          void this.acceptSignal(message).catch(() => {});
        });
      } catch {
        const error = new PeerError('configuration', 'The signaling adapter could not subscribe');
        this.terminate('failed', error);
        throw error;
      }
    }
  }

  get state(): ConnectionState { return this.currentState; }

  get maxPayloadBytes(): number {
    const native = this.connection.sctp?.maxMessageSize;
    return Math.min(this.payloadLimit, native && native > 0 ? Math.max(0, native - FRAME_OVERHEAD) : this.payloadLimit);
  }

  get deliveryModes(): ReadonlySet<Delivery> {
    return new Set([...this.channels].filter(([, channel]) => channel.readyState === 'open').map(([mode]) => mode));
  }

  start(): Promise<void> { return this.negotiation.start(); }
  acceptSignal(message: unknown): Promise<void> { return this.negotiation.accept(message); }
  onSignal(listener: (message: SignalMessage) => void): Unsubscribe { return this.listen(this.signalListeners, listener); }
  onMessage(listener: (payload: Payload, delivery: Delivery) => void): Unsubscribe { return this.listen(this.messageListeners, listener); }
  onStateChange(listener: (state: ConnectionState) => void): Unsubscribe { return this.listen(this.stateListeners, listener); }
  onError(listener: (error: SessionError) => void): Unsubscribe { return this.listen(this.errorListeners, listener); }

  send(payload: Payload, delivery: Delivery = 'reliable'): SendResult {
    if (this.state !== 'connected') return { ok: false, reason: 'not-connected' };
    const channel = this.channels.get(delivery);
    if (!channel || channel.readyState !== 'open') return { ok: false, reason: 'unsupported-delivery' };
    const frame = encodePayload(payload, this.maxPayloadBytes);
    if ('reason' in frame) return { ok: false, reason: frame.reason };
    return this.write(channel, frame.bytes);
  }

  async ping(timeoutMs = 5000): Promise<number> {
    option('ping timeout', timeoutMs, 30_000);
    const channel = this.channels.get('reliable');
    if (this.state !== 'connected' || !channel) throw new PeerError('transport', 'Peer is not connected');
    if (this.pendingPing) throw new PeerError('transport', 'A ping is already pending');
    const id = this.pingId = (this.pingId + 1) >>> 0;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => this.rejectPing('Ping timed out'), timeoutMs);
      this.pendingPing = { id, started: performance.now(), timer, resolve, reject };
      const result = this.write(channel, encodeControl('ping', id));
      if (!result.ok) this.rejectPing('Could not send ping: ' + result.reason);
    });
  }

  async getIcePath(): Promise<IcePath | undefined> {
    if (this.lifecycle.signal.aborted) return undefined;
    const stats = await this.connection.getStats();
    if (this.lifecycle.signal.aborted) return undefined;
    const values = new Map<string, Stats>();
    let pairId: string | undefined;
    let legacySelected: Stats | undefined;
    stats.forEach((entry: Stats, key) => {
      values.set(key, entry);
      if (entry.type === 'transport' && entry.selectedCandidatePairId) pairId = entry.selectedCandidatePairId;
      if (entry.type === 'candidate-pair' && entry.selected === true) legacySelected = entry;
    });
    const pair = (pairId && values.get(pairId)) || legacySelected;
    const local = values.get(pair?.localCandidateId ?? '')?.candidateType;
    const remote = values.get(pair?.remoteCandidateId ?? '')?.candidateType;
    if (local && remote) return { localCandidateType: local, remoteCandidateType: remote };
  }

  disconnect(): void { this.terminate('closed', undefined, true); }

  private listen<Args extends unknown[]>(listeners: Set<(...args: Args) => void>, listener: (...args: Args) => void): Unsubscribe {
    if (!this.lifecycle.signal.aborted) listeners.add(listener);
    return () => { listeners.delete(listener); };
  }

  private report(error: PeerError): void { invoke(this.errorListeners, error); }

  private beginSetup(): void {
    this.setupTimer ??= setTimeout(() => {
      this.terminate('failed', new PeerError('transport', 'WebRTC setup timed out'));
    }, this.setupTimeout);
  }

  private emitSignal(message: SignalMessage): void {
    if (this.lifecycle.signal.aborted) return;
    const adapter = this.adapter;
    if (adapter) {
      if (this.outgoing >= MAX_OUTBOX) {
        this.terminate('failed', new PeerError('signaling', 'Signaling adapter backlog exceeded the limit'));
        return;
      }
      this.outgoing++;
      this.outbox = this.outbox.then(async () => {
        if (!this.lifecycle.signal.aborted) await adapter.send(message);
      }).catch(() => {
        if (!this.lifecycle.signal.aborted) this.terminate('failed', new PeerError('signaling', 'Signaling adapter send failed'));
      }).finally(() => { this.outgoing--; });
    }
    invoke(this.signalListeners, message);
  }

  private channelMode(channel: RTCDataChannel): Delivery | undefined {
    if (channel.maxPacketLifeTime !== null) return;
    if (channel.label === CHANNELS.reliable && channel.ordered && channel.maxRetransmits === null) return 'reliable';
    if (channel.label === CHANNELS.unreliable && !channel.ordered && channel.maxRetransmits === 0) return 'unreliable';
  }

  private attach(delivery: Delivery, channel: RTCDataChannel): void {
    this.channels.set(delivery, channel);
    channel.binaryType = 'arraybuffer';
    const { signal } = this.lifecycle;
    channel.addEventListener('open', () => this.updateState(), { signal });
    channel.addEventListener('message', (event: MessageEvent<unknown>) => this.receive(channel, delivery, event.data), { signal });
    channel.addEventListener('close', () => {
      this.channels.delete(delivery);
      if (delivery === 'reliable') this.terminate('closed');
    }, { signal });
    channel.addEventListener('error', () => {
      const error = new PeerError('transport', delivery + ' WebRTC data channel failed');
      if (delivery === 'reliable') this.terminate('failed', error);
      else {
        this.channels.delete(delivery);
        channel.close();
        this.report(error);
      }
    }, { signal });
    this.updateState();
  }

  private updateState(): void {
    const native = this.connection.connectionState;
    if (native === 'failed') { this.terminate('failed', new PeerError('transport', 'WebRTC connection failed')); return; }
    if (native === 'closed') { this.terminate('closed'); return; }
    if (native === 'disconnected') {
      this.rejectPing('Peer disconnected during ping');
      this.transition('disconnected');
    } else if (native === 'connected' && this.channels.get('reliable')?.readyState === 'open') {
      clearTimeout(this.setupTimer);
      this.transition('connected');
    }
  }

  private transition(state: ConnectionState): void {
    if (state === this.currentState) return;
    this.currentState = state;
    invoke(this.stateListeners, state);
  }

  private write(channel: RTCDataChannel, data: Uint8Array<ArrayBuffer>): SendResult {
    if (channel.readyState !== 'open') return { ok: false, reason: 'not-connected' };
    if (channel.bufferedAmount + data.byteLength > this.bufferLimit) return { ok: false, reason: 'backpressure' };
    try {
      channel.send(data);
      return { ok: true };
    } catch (error) {
      if (error instanceof DOMException && error.name === 'OperationError') return { ok: false, reason: 'backpressure' };
      this.report(new PeerError('transport', 'WebRTC could not send the data frame'));
      return { ok: false, reason: 'transport-error' };
    }
  }

  private receive(channel: RTCDataChannel, delivery: Delivery, data: unknown): void {
    try {
      const frame = decodeFrame(data, this.payloadLimit);
      if (frame.kind === 'payload') {
        invoke(this.messageListeners, frame.payload, delivery);
      } else if (delivery !== 'reliable' || (this.connection.sctp?.maxMessageSize ?? Infinity) < CONTROL_BYTES) {
        throw new Error('Control frame is incompatible with this channel');
      } else if (frame.kind === 'ping') {
        this.write(channel, encodeControl('pong', frame.id));
      } else if (this.pendingPing?.id === frame.id) {
        const ping = this.pendingPing;
        delete this.pendingPing;
        clearTimeout(ping.timer);
        ping.resolve(performance.now() - ping.started);
      }
    } catch {
      this.report(new PeerError('protocol', 'Rejected a malformed or oversized data frame'));
    }
  }

  private rejectPing(message: string): void {
    const ping = this.pendingPing;
    if (!ping) return;
    delete this.pendingPing;
    clearTimeout(ping.timer);
    ping.reject(new PeerError('transport', message));
  }

  private terminate(state: 'closed' | 'failed', error?: PeerError, graceful = false): void {
    if (this.lifecycle.signal.aborted) return;
    this.currentState = state;
    this.lifecycle.abort();
    this.negotiation.stop();
    clearTimeout(this.setupTimer);
    this.rejectPing('Peer closed during ping');
    const unsubscribe = this.unsubscribeAdapter;
    delete this.unsubscribeAdapter;
    if (unsubscribe) {
      try { unsubscribe(); } catch { error ??= new PeerError('signaling', 'Signaling adapter unsubscribe failed'); }
    }
    const reliable = this.channels.get('reliable');
    if (graceful && reliable?.readyState === 'open') {
      // Closing the data channel first lets the browser notify the other peer before DTLS teardown.
      const finish = () => {
        clearTimeout(timer);
        reliable.removeEventListener('close', finish);
        this.connection.close();
      };
      const timer = setTimeout(finish, CLOSE_GRACE_MS);
      reliable.addEventListener('close', finish, { once: true });
      for (const channel of this.channels.values()) channel.close();
    } else {
      this.connection.close();
    }
    this.channels.clear();
    this.signalListeners.clear();
    this.messageListeners.clear();
    if (error) this.report(error);
    invoke(this.stateListeners, state);
    this.stateListeners.clear();
    this.errorListeners.clear();
  }
}

interface Stats {
  type: string;
  selectedCandidatePairId?: string;
  /** Older Firefox stats expose the selected pair directly. */
  selected?: boolean;
  localCandidateId?: string;
  remoteCandidateId?: string;
  candidateType?: RTCIceCandidateType;
}
