import type { ConnectedSession, Payload } from 'backyard-connect/core';

export function track(session: ConnectedSession) {
  let latest: Payload | undefined;
  session.onMessage((message) => { latest = message; });
  return {
    state: () => session.state,
    latest: () => latest,
    send: (message: Payload) => session.send(message),
    disconnect: () => session.disconnect(),
  };
}
