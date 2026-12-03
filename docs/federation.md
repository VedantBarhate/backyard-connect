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

The demo launches two loopback HTTP listeners with distinct passphrase verifiers, credential keys and in-memory stores. It sets reciprocal origin allowlists and keeps cookies separate by local port. Both instances run on one machine. The normal browser policy requires HTTPS and exact, configured DNS origins. Stop the demo with Ctrl+C.

## Client and server

The browser entry point `@backyard-connect/federation` exposes `createFederationClient` and Smart Room Code encode/decode functions. Set `trustedOrigins` explicitly. The server entry point `@backyard-connect/federation/server` exposes `createFederationHandlers`. Supply the instance's Core backend and atomic store, exact origin, allowlisted peer origins, and application ID and version. Set `allowLoopbackHttp` only for local development. The two handlers have distinct roles.

| Path | Credentials and purpose |
| --- | --- |
| `/api/federation` | Same-origin owner cookie for login, local authorization, room creation, and owner signaling. |
| `/api/federation/peer` | Allowlisted cross-origin browser requests for joining or operating the guest seat. Join uses the invitation plus a retry proof. Later requests use a bearer bound to the room and presenting origin. |

Deploy the module on each origin with its own owner verifier, credential key and store. Cross-origin requests omit cookies and refuse redirects. The creator enforces CORS preflight and the actual request origin, but also requires the scoped invitation or guest token. CORS controls browser access. The invitation and bearer establish authority on the creator. The joining site authenticates its own owner for join and resume. This local authentication is between that user and their own deployment.

## Smart Room Code and compatibility

`BYC1.<base64url>` holds versioned JSON with the creator's exact origin, room ID, scoped invitation and required compatibility metadata. The compatibility tuple is the wire protocol version, app ID and app version. The browser validates the code and its configured destination before contacting the creator. The creator validates the tuple against its deployment and checks the room's stored tuple in the same Core transaction that consumes the invitation. A mismatch leaves the seat and invitation available. Treat the code as a secret and share it privately. Base64url is an encoding.

An exact retry from the same origin during the invitation window recovers the same guest credential. Retaining that credential supports `resumeGuest()` with local owner authorization. Remote leave invalidates the guest credential and consumes the original invitation permanently. See the [Rooms guide](rooms.md) for the shared mailbox bounds and recovery behavior.

The source references were the [alternative Federation architecture](https://github.com/VedantBarhate/bkyrd-conn/blob/58d6fdc08c895f81508fc56fbdc2951266c91bf0/ARCHITECTURE.md) and [Smart Room Code implementation](https://github.com/VedantBarhate/bkyrd-conn/blob/58d6fdc08c895f81508fc56fbdc2951266c91bf0/packages/protocol/src/smart-code.ts). Local and hosted evidence is tracked in the [Stage 5 report](stages/stage-05-report.md) and [feasibility runbook](feasibility/README.md).
