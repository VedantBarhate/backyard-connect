# Stage 2 implementation report

**Date** 2026-12-03

**Status** Core networking implemented. The Stage 2 exit gate passed in two real browser contexts on one machine.

## Implementation completed

- Added the browser `createPeer()` entry point. One peer initiates negotiation. The other accepts an offer and emits an answer. Applications can copy versioned SDP and trickled ICE manually or supply a `SignalingTransport`.
- Implemented a reliable, ordered data channel and an optional unordered channel with zero retransmissions. Core exposes channel availability and sends UTF-8 text, JSON, and binary data with explicit results for invalid payloads, size limits, unavailable transport, and buffer pressure.
- Added ping/pong round-trip measurement, ICE candidate-pair reporting, configurable STUN and TURN settings, and explicit setup timeout and error handling.
- Implemented connection state notifications, signaling unsubscribe, and peer cleanup. Manual close waits briefly for the reliable data channel to close before tearing down the native peer connection.
- Added a local two-tab demo that uses the actual Core workspace package. The demo's loopback process serves static files. Signal exchange is manual and application messages use WebRTC.

## Files created or modified

| Area | Files |
| --- | --- |
| Core | Updated `packages/core/src/index.ts`. Added `packages/core/src/peer.ts`, `negotiation.ts`, `frames.ts`, and `peer-error.ts` in the same directory. |
| Demo | Added `examples/basic-p2p/index.html`, `client.mjs`, `serve.mjs`, and `README.md`. |
| Tests and workflow | Added `tests/frames.test.ts` and `tests/core-browser.mjs`. Updated `.github/workflows/ci.yml` to run the browser integration on Linux after the existing workspace checks. |
| Workspace | Updated `package.json` and `pnpm-lock.yaml`. esbuild is now a direct, pinned development dependency for the standalone demo bundle. |
| Documentation | Updated `README.md`, `ARCHITECTURE.md`, `docs/protocol.md`, and `PROGRESS.md`. Added this report. |

## Technical decisions and reasoning

| Decision | Reasoning |
| --- | --- |
| One active offer/answer exchange per peer | An explicit initiator keeps the first transport predictable. Out-of-order ICE is queued until the matching remote description arrives, duplicate SDP and candidates are suppressed, and completion markers are advisory so reordered delivery can still supply late candidates. |
| Reuse the Stage 1 signaling schema | Both manual calls and adapters validate the same versioned message format. Negotiation and adapter backlogs are bounded. The adapter owns authentication and delivery for its signaling path. |
| Compact binary frames over WebRTC data channels | A one-byte tag identifies text, JSON, binary and ping control messages. Native data-channel message boundaries avoid an application-level framing buffer. Core accounts for its own header when applying the negotiated SCTP maximum. [WebRTC specification](https://www.w3.org/TR/webrtc/) |
| Limit both incoming data and native send buffering | The default application payload ceiling is 16 KiB, and the outbound buffer ceiling is 256 KiB per channel. Core refuses sends over the local bounds. This keeps retry and drop decisions with the calling application. |
| Expose measured ping and candidate types | The reliable-channel ping measures application-observed round-trip time. Candidate-type statistics describe the selected path without emitting addresses or signaling credentials. |
| Run the demo against the built browser entry | A development-only bundle exercises private package exports without importing the server entry. The demo doubles as the real-browser manual-signaling test. |

## Tests and results

Executed on Windows with Node.js 24.13.0 and pnpm 10.28.2. Browser commands used `BACKYARD_BROWSER_CHANNEL=chrome` and installed headless Chrome, reported as Chromium 158.0.8127.38.

| Command | Result |
| --- | --- |
| `pnpm install --frozen-lockfile` | Passed after updating the lockfile for the demo's direct esbuild dependency. |
| `pnpm check` | Passed lint, both package builds, Node and browser type checks, and **13 Vitest tests across 3 files**. The five new tests cover UTF-8 and payload bounds, binary subviews, invalid JSON, malformed frames, and the ping control encoding. |
| `pnpm test:browser` | Passed four scenarios. The real demo handled reordered ICE, replayed signaling, text, ping, and close detection. Two adapter pairs exercised ordered text, JSON and binary delivery, reverse text, optional unreliable delivery and its disabled case, oversized payloads, receiver rejection, backpressure, and close/unsubscribe on both peers. Failure coverage included setup timeout, malformed signaling, and adapter-send rejection. |
| `pnpm probe:browser` | Passed the Stage 1 loopback CORS and native WebRTC regression. |

The adapter pairs selected `host / host` ICE with no STUN or TURN configuration. In this run, ping reported **1.70 ms** with the optional channel and **1.40 ms** with only the reliable channel. Both are same-machine observations. The browser tests verified that native peer connections closed and that adapter listeners were removed.

The new Linux GitHub Actions browser step has local command evidence from Chrome. Its hosted CI run remains to be observed after the user publishes the changes to GitHub.

## Infrastructure feasibility and pending checks

The [Stage 1 implementation report](stage-01-report.md) and the [feasibility runbook](../feasibility/README.md) retain the previous results and manual procedures.

| Check | Outstanding evidence |
| --- | --- |
| Vercel Hobby and hosted signaling | Deploy the disposable HTTPS mailbox, measure setup traffic, request count, timing, and provider usage. Native WebSockets are available for a later comparison after the HTTPS baseline is measured. |
| Upstash Redis | Verify Marketplace provisioning and credential injection, simultaneous live writes, provider-side TTL and expiry, and command usage. |
| Two-deployment browser signaling | Verify the browser flow over distinct deployed HTTPS origins, including preflight, credential handling, and deployment protection. The production policy for unrelated independent origins remains open. |
| STUN, TURN, and separate networks | Test external STUN outcomes, forced relay using short-lived TURN credentials, and peer-to-peer connectivity across different networks. |

## Known limitations

- Core provides one two-browser exchange per peer session. Reconnect workflows, ICE restarts, simultaneous offers, and renegotiation are outside the implemented lifecycle. A transient native disconnect can recover within the same connection. Only orderly closure was verified in real browsers.
- Delivery and authentication of signaling messages depend on the application's signaling route. For asymmetric configured payload limits, the caller should send within the smaller limit. Ping is measured on the ordered channel and can reflect queuing.
- Browser evidence covers local Chromium. Cross-browser compatibility, network failures, and relay reliability remain open. The current measurements establish the local Stage 2 gate.
- Room admission, passphrase handling, storage adapters, and hosted production workflows are later work. The server admission interface remains a contract.

## Manual actions and readiness

Review the changes and handle any Git commit and push. The [demo guide](../../examples/basic-p2p/README.md) reproduces the two-tab flow. The [feasibility runbook](../feasibility/README.md) describes the disposable Vercel and Upstash setup and the forced TURN check.

Stage 2 met its exit criteria. Two real browser contexts exchanged text and binary data, detected closure, and cleaned up, with the local network conditions recorded above. The repository is ready for Stage 3 backend primitives once explicitly approved.
