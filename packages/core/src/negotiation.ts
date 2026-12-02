import { PROTOCOL_VERSION, signalMessageSchema } from '@backyard-connect/protocol';
import type { SignalMessage } from '@backyard-connect/protocol';
import { PeerError } from './peer-error.js';

type Description = Extract<SignalMessage, { kind: 'description' }>;
type Candidate = Extract<SignalMessage, { kind: 'candidate' }>;
const MAX_CANDIDATES = 128;
const MAX_PENDING_SIGNALS = 128;

export class Negotiation {
  private queue: Promise<void> = Promise.resolve();
  private pending = 0;
  private stopped = false;
  private exchangeId?: string;
  private remote?: Description;
  private readonly earlyCandidates = new Map<string, Candidate>();
  private readonly seenCandidates = new Set<string>();
  private readonly localCandidates: Candidate[] = [];
  private localCandidateCount = 0;
  private localDescriptionSent = false;
  private role?: 'initiator' | 'responder';
  private readonly native: RTCPeerConnection;

  constructor(
    connection: RTCPeerConnection,
    private readonly begin: () => void,
    private readonly openChannels: () => void,
    private readonly emit: (signal: SignalMessage) => void,
    private readonly report: (error: PeerError, fatal: boolean) => void,
    lifecycle: AbortSignal,
  ) {
    this.native = connection;
    connection.addEventListener('icecandidate', (event) => this.localCandidate(event.candidate), { signal: lifecycle });
  }

  start(): Promise<void> {
    return this.enqueue(async () => {
      if (this.role) throw new PeerError('signaling', 'This peer is already negotiating');
      this.begin();
      this.role = 'initiator';
      const bytes = crypto.getRandomValues(new Uint8Array(16));
      this.exchangeId = Array.from(bytes, (value) => value.toString(16).padStart(2, '0')).join('');
      this.earlyCandidates.clear();
      this.openChannels();
      await this.sendDescription('offer', await this.native.createOffer());
    });
  }

  accept(input: unknown): Promise<void> {
    if (this.stopped) return Promise.reject(new PeerError('signaling', 'Peer is closed'));
    const parsed = signalMessageSchema.safeParse(input);
    if (!parsed.success) return this.reject('protocol', 'Invalid signaling envelope');
    const signal = parsed.data;
    return this.enqueue(async () => {
      if (signal.kind === 'candidate') {
        await this.acceptCandidate(signal);
        return;
      }
      if (this.remote?.exchangeId === signal.exchangeId && this.remote.role === signal.role && this.remote.sdp === signal.sdp) {
        return;
      }
      const expected = this.role === 'initiator' ? 'answer' : 'offer';
      if (this.remote || signal.role !== expected || (this.exchangeId && this.exchangeId !== signal.exchangeId)) {
        throw new PeerError('protocol', 'Unexpected description for the active exchange');
      }
      this.begin();
      this.role ??= 'responder';
      this.exchangeId = signal.exchangeId;
      await this.native.setRemoteDescription({ type: signal.role, sdp: signal.sdp });
      if (this.stopped) return;
      this.remote = signal;
      for (const candidate of this.earlyCandidates.values()) {
        if (this.stopped) return;
        await this.acceptCandidate(candidate);
      }
      this.earlyCandidates.clear();
      if (signal.role === 'offer' && !this.stopped) {
        await this.sendDescription('answer', await this.native.createAnswer());
      }
    });
  }

  stop(): void {
    this.stopped = true;
    this.earlyCandidates.clear();
    this.localCandidates.length = 0;
    this.seenCandidates.clear();
    delete this.remote;
  }

  private enqueue(operation: () => Promise<void>): Promise<void> {
    if (this.stopped) return Promise.reject(new PeerError('signaling', 'Peer is closed'));
    if (this.pending >= MAX_PENDING_SIGNALS) return this.reject('signaling', 'Too many pending signaling operations');
    this.pending++;
    const next = this.queue.then(async () => {
      if (this.stopped) throw new PeerError('signaling', 'Peer is closed');
      try {
        await operation();
      } catch (error) {
        const fault = error instanceof PeerError ? error : new PeerError('transport', 'WebRTC negotiation failed');
        if (!this.stopped) this.report(fault, !(error instanceof PeerError));
        throw fault;
      }
    }).finally(() => { this.pending--; });
    this.queue = next.catch(() => {});
    return next;
  }

  private reject(code: PeerError['code'], message: string): Promise<never> {
    const error = new PeerError(code, message);
    this.report(error, false);
    return Promise.reject(error);
  }

  private async acceptCandidate(signal: Candidate): Promise<void> {
    if (this.exchangeId && signal.exchangeId !== this.exchangeId) return;
    // End markers are advisory so reordered delivery cannot preempt a late candidate.
    if (!signal.candidate?.candidate) return;
    const key = JSON.stringify(signal.candidate);
    if (!this.remote) {
      const scopedKey = signal.exchangeId + ':' + key;
      if (this.earlyCandidates.has(scopedKey)) return;
      if (this.earlyCandidates.size >= MAX_CANDIDATES) throw new PeerError('signaling', 'Too many early ICE candidates');
      this.earlyCandidates.set(scopedKey, signal);
      return;
    }
    if (this.seenCandidates.has(key)) return;
    if (this.seenCandidates.size >= MAX_CANDIDATES) throw new PeerError('signaling', 'Too many ICE candidates');
    this.seenCandidates.add(key);
    try {
      await this.native.addIceCandidate(signal.candidate);
    } catch {
      if (!this.stopped) this.report(new PeerError('protocol', 'WebRTC rejected an ICE candidate'), false);
    }
  }

  private async sendDescription(role: Description['role'], description: RTCSessionDescriptionInit): Promise<void> {
    if (this.stopped) return;
    await this.native.setLocalDescription(description);
    if (this.stopped || !this.exchangeId) return;
    this.send({ version: PROTOCOL_VERSION, exchangeId: this.exchangeId, kind: 'description', role, sdp: description.sdp ?? '' });
    this.localDescriptionSent = true;
    for (const candidate of this.localCandidates.splice(0)) this.send(candidate);
  }

  private localCandidate(candidate: RTCIceCandidate | null): void {
    if (this.stopped || !this.exchangeId) return;
    if (this.localCandidateCount >= MAX_CANDIDATES) {
      this.report(new PeerError('signaling', 'Too many local ICE candidates'), true);
      return;
    }
    this.localCandidateCount++;
    const signal: Candidate = {
      version: PROTOCOL_VERSION,
      exchangeId: this.exchangeId,
      kind: 'candidate',
      candidate: candidate && {
        candidate: candidate.candidate,
        sdpMid: candidate.sdpMid,
        sdpMLineIndex: candidate.sdpMLineIndex,
        usernameFragment: candidate.usernameFragment ?? null,
      },
    };
    if (this.localDescriptionSent) {
      this.send(signal);
    } else {
      this.localCandidates.push(signal);
    }
  }

  private send(signal: SignalMessage): void {
    if (this.stopped) return;
    if (signalMessageSchema.safeParse(signal).success) {
      this.emit(signal);
    } else {
      this.report(new PeerError('protocol', 'Local signal violates the wire limits'), true);
    }
  }
}
