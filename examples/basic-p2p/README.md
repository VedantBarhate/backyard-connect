# Standalone Core demo

From the repository root, install dependencies and run:

```sh
pnpm install --frozen-lockfile
pnpm demo:p2p
```

1. Open the printed loopback URL in two tabs. Click **Start offer** in one tab.
2. Copy **Outgoing signals** from that tab into **Incoming signals** in the other tab and click **Apply signals**.
3. Copy the answering tab's outgoing signals back. Repeat in either direction if new ICE entries appear. Core tolerates duplicates. The final null candidate indicates that local gathering finished.
4. When both tabs show **connected**, send text, try **Ping**, and disconnect from either tab. Reload both tabs to start a new session.

The local HTTP process serves static demo assets and binds to loopback. It carries no signaling or application traffic. The demo uses the browsers' default host-candidate setup because no ICE servers are supplied. Share signaling data only with the intended peer.

## Using Core

Use one `PeerSession` per browser. Register all listeners before calling `start()` on the initiator. Responders automatically answer an accepted offer.

```ts
import { createPeer } from '@backyard-connect/core';

const peer = createPeer({ unreliable: true });
peer.onError(({ code, message }) => console.error(code, message));
peer.onSignal((signal) => sendToTrustedPeer(signal));
peer.onMessage((payload, mode) => handleMessage(payload, mode));

await peer.start(); // Only on the initiating browser
// For each incoming wire value on either browser:
await peer.acceptSignal(suppliedSignal);
```

Replace the sample callbacks with application code. With a `SignalingTransport` passed as `{ signaling }`, Core calls the adapter's `send` and `subscribe`. Use one signaling route per peer pair. Adapters own their delivery, peer authentication, cancellation, and request deadlines. Core serializes outgoing adapter sends and unsubscribes during teardown. The adapter's in-flight I/O can finish independently.

Wait for `connected` before calling `send`. It accepts explicitly tagged text, JSON, or `Uint8Array` payloads. Check its result and use `deliveryModes` before sending an unreliable update. Backpressure is a synchronous refusal. The application decides when to retry or drop data. `ping()` returns the round-trip time over the reliable channel. `getIcePath()` reports the selected candidate types when browser statistics are available. Supply your own `iceServers` and optionally `iceTransportPolicy` for network paths requiring STUN or TURN.

## Browser tests

```sh
pnpm build
pnpm exec playwright install chromium
pnpm test:browser
```

Set `BACKYARD_BROWSER_CHANNEL=chrome` or `msedge` to use an installed browser instead of downloading Chromium. Hosted Vercel, Redis, and TURN experiments have [separate instructions](../../docs/feasibility/README.md).
