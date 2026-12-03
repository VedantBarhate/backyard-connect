import { createPeer } from 'backyard-connect/core';
import type { SignalMessage } from 'backyard-connect/core';
import { track } from './session.js';

const peer = createPeer();
export const app = {
  ...track(peer),
  start: () => peer.start(),
  accept: (signal: unknown) => peer.acceptSignal(signal),
  onSignal: (listener: (message: SignalMessage) => void) => peer.onSignal(listener),
};
