# Backyard Federation

Federation connects two independently configured Backyard instances. Alice signs in on her site, creates a room, and shares its Smart Room Code. Bob signs in on his own site and pastes the code there. Bob's browser contacts Alice's instance for admission and signaling. Alice's store owns the room, guest reservation, readiness and mailbox. Bob's store holds Bob's local owner session. The browsers exchange application data over Core WebRTC.

## Run two local instances

In PowerShell from the repository root:

```powershell
pnpm install --frozen-lockfile
$env:BACKYARD_FEDERATION_A_PASSPHRASE = 'demo-alice-only-123'
$env:BACKYARD_FEDERATION_B_PASSPHRASE = 'demo-bob-only-12345'
pnpm demo:federation
```

1. Open the printed A and B URLs in separate browser profiles or contexts.
2. Sign in to A with A's passphrase, create a room, and copy the Smart Room Code.
3. Sign in to B with B's passphrase and join using the code. Keep each browser on its own URL.
4. Send text or sample bytes, mark both seats ready, and reload B to reconnect. Reload opens a fresh signaling generation and clears readiness. Leave the room to release its seat.

The demo launches two loopback HTTP listeners with distinct passphrase verifiers, credential keys and in-memory stores. It keeps cookies separate by local port. Both instances run on one machine. In production, Federation uses exact HTTPS DNS origins. Stop the demo with Ctrl+C.

## Client and server

The browser entry point `@backyard-connect/federation` exposes `createFederationClient` and Smart Room Code encode/decode functions. The joining browser learns the peer address from the code. The server entry point `@backyard-connect/federation/server` exposes `createFederationHandlers`. Supply the instance's Core backend and atomic store, its own exact origin, and its application ID and version. Applications that restrict Federation to known sites can supply `trustedOrigins` in the browser and `allowedRemoteOrigins` on the server. Set `allowLoopbackHttp` only for local development.

| Path | Credentials and purpose |
| --- | --- |
| `/api/federation` | Same-origin owner cookie for login, local authorization, room creation, and owner signaling. |
| `/api/federation/peer` | Cross-origin requests for joining or operating the guest seat. Join uses a valid, unused invitation plus a retry proof. Later requests use a bearer bound to the room and joining origin. |

Deploy the module on each origin with its own owner verifier, credential key and store. Cross-origin requests omit cookies and refuse redirects. A valid preflight lets the browser attempt a request. The creator authorizes admission with a valid invitation, and authorizes later requests with the scoped guest token and the joining origin. Share each code only with the intended guest. The first eligible holder to join claims the single seat. The joining site authenticates its own owner for join and resume.

## Deploy the Federation demo on Vercel

1. Publish the same source to each GitHub fork. In each Vercel account, import its fork and choose `examples/federation-demo` as the root directory. Use the **Other** preset and Node.js **24.x**. Enable **Include source files outside of the Root Directory** and keep Vercel system environment variables enabled. The checked-in build configuration assembles the demo and its shared workspace packages. [Vercel monorepo setup](https://vercel.com/docs/monorepos/monorepo-faq)
2. Connect a separate Upstash database to each project through Vercel Marketplace. Set a different `BACKYARD_OWNER_PASSPHRASE` in each project's Production environment and deploy. The app uses the bundled demo identity, its own production domain, and invite-based discovery.
3. Open both stable production domains, sign in locally, create a room on either deployment, then paste its Smart Room Code on the other. See the [live deployment checklist](feasibility/stage-07-live.md#1-prepare-the-three-test-apps) for the remaining checks.

Hosted Federation demo builds use Google's public STUN server at `stun:stun.l.google.com:19302` by default. `BACKYARD_FEDERATION_STUN_URLS` can override it with a comma-separated list of STUN URLs. If WebRTC fails, both updated demo browsers can exchange messages through the creator's HTTPS API and Redis store. The guest stays on its own site and uses the existing cross-origin bearer. See [SDK relay behavior and privacy](sdk.md#https-fallback-for-rooms-and-federation). [WebRTC peer connections](https://webrtc.org/getting-started/peer-connections)

For your own application, see the [SDK deployment settings](sdk.md#federation-on-vercel). The CLI-generated standalone demo remains available for worker timing and response-header checks.

## Smart Room Code and compatibility

`BYC1.<base64url>` holds versioned JSON with the creator's exact origin, room ID, scoped invitation and required compatibility metadata. The compatibility tuple is the wire protocol version, app ID and app version. The browser validates the code and its destination before contacting the creator. The creator validates the tuple against its deployment and checks the room's stored tuple in the same Core transaction that consumes the invitation. A mismatch leaves the seat and invitation available. Treat the code as a secret and share it privately. Base64url is an encoding.

An exact retry from the same origin during the invitation window recovers the same guest credential. Retaining that credential supports `resumeGuest()` with local owner authorization. Remote leave invalidates the guest credential and consumes the original invitation permanently. See the [Rooms guide](rooms.md) for the shared mailbox bounds and recovery behavior.

The source references were the [alternative Federation architecture](https://github.com/VedantBarhate/bkyrd-conn/blob/58d6fdc08c895f81508fc56fbdc2951266c91bf0/ARCHITECTURE.md) and [Smart Room Code implementation](https://github.com/VedantBarhate/bkyrd-conn/blob/58d6fdc08c895f81508fc56fbdc2951266c91bf0/packages/protocol/src/smart-code.ts). Local and hosted evidence is tracked in the [Stage 5 report](stages/stage-05-report.md) and [feasibility runbook](feasibility/README.md).
