import type { SessionError } from './index.js';

export class PeerError extends Error implements SessionError {
  constructor(readonly code: SessionError['code'], message: string) {
    super(message);
    this.name = 'PeerError';
  }
}
