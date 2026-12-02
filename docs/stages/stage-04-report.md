# Stage 4 implementation report

**Date** 2026-12-03

**Status** Rooms implemented and verified on one local instance with real browser peers. The live Vercel and Upstash exit check remains pending.

## Implementation completed

- Added a standalone Rooms browser client and a Node-only handler. The owner signs in, creates a room and shares a scoped invitation. The guest joins on the owner's origin without an account or owner session.
- Reused Core's passphrase verification, owner sessions, atomic guest admission, rate limiting, wire validation, and WebRTC transport. Extended the existing room record with connection generations and a guest departure transition.
- Added automatic offer, answer and trickled ICE exchange through expiring HTTPS mailboxes. Application messages travel on Core WebRTC data channels.
- Implemented readiness, guest leave and replacement, owner close, room and mailbox expiry, and basic reconnection. Reloading with a retained credential or requesting a reconnect starts a fresh generation and clears readiness.
- Added a loopback demo, a Vercel Function entry point, static build configuration, and a Redis REST-backed hosted setup with no in-memory fallback.

## Files created or modified

| Area | Files |
| --- | --- |
| Core server | Updated `packages/core/src/server-backend.ts` and `packages/core/src/server.ts`. |
| Rooms package | Added `packages/rooms/package.json`, `tsconfig.json`, `src/index.ts`, `src/server.ts`, `src/wire.ts`, and `src/mailbox.ts`. |
| Demo and deploy template | Added `examples/rooms-demo/package.json`, `index.html`, `style.css`, `client.mjs`, `build.mjs`, `serve.mjs`, `secrets.mjs`, `api/rooms.mjs`, `vercel.json`, and `README.md`. |
| Workspace and CI | Updated `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `.github/workflows/ci.yml`, and `.env.example`. |
| Tests | Added `tests/rooms.test.ts` and `tests/rooms-browser.mjs`. Updated `tests/browser-exports.ts`. |
| Project documentation | Added `docs/rooms.md` and this report. Updated `README.md`, `ARCHITECTURE.md`, `PROGRESS.md`, and `docs/feasibility/README.md`. |

## Technical decisions and reasoning

| Decision | Reasoning |
| --- | --- |
| One endpoint with scoped credentials | Exact same-origin JSON POSTs keep Rooms on one instance. Owner authentication uses an HTTP-only, SameSite Strict cookie with the Secure host-only form on HTTPS. Guest access uses a room-scoped bearer. A full invitation carries both room ID and a high-entropy credential. |
| Compose Core | The Rooms client creates a Core peer and supplies an HTTP signaling adapter. The server delegates admission and readiness to the existing backend. The browser and Node package boundaries remain distinct. |
| Generation stored on the Core room record | Admission, departure and explicit reconnect advance one atomic generation. Each sender's mailbox is scoped to that generation. Duplicate descriptions and ICE are handled by the mailbox and Core. Rotating the generation prevents stale traffic and readiness from affecting a replacement connection. |
| Bounded polling and storage | Polling avoids a long-lived server process. Each sender's temporary mailbox has an absolute two-minute setup deadline, 129 messages, at most 384 KiB, and cursor pages of 16. Request bodies are bounded and control operations are throttled. Connected sessions slow their polling and transient network errors back off. Measure request and command usage on the intended deployment before choosing a long-term signaling baseline. |
| One hosted Vercel project with one Redis primary | The demo uses a Web Standard Node Function and a browser-only static bundle. Server credentials remain in environment configuration. Redis supplies shared state across invocations. [Vercel Node runtime](https://vercel.com/docs/functions/runtimes/node-js) · [Vercel monorepo setup](https://vercel.com/docs/monorepos/monorepo-faq) |

## Tests and results

Executed on Windows with Node.js 24.13.0, pnpm 10.28.2, and installed headless Chrome (Chromium 158.0.8127.38).

| Command | Result |
| --- | --- |
| `pnpm install --frozen-lockfile` | Passed after adding the Rooms and demo workspaces. |
| `pnpm check` | Passed lint, package builds, both TypeScript checks, and **29 tests**. The five Rooms HTTP cases cover denied origins, unauthorized requests, secure-cookie behavior, oversize and malformed input, expired and reused invitations, cross-room authorization, signal role, deduplication and pagination, stale generations, and expiry. The seven optional Redis contract variants are skipped by this default run without the Redis test configuration. |
| `pnpm --filter @backyard-connect/rooms-demo build:assets` | Passed and emitted the browser assets used by the Vercel template. |
| `pnpm test:rooms` (memory) | Passed the real browser workflow on loopback using the memory adapter. The selected ICE pair was host / host. |
| `pnpm test:rooms` (Redis) | Passed the same workflow with real Redis 7.0.15 on loopback and selected host / host ICE. Redis ran in WSL from checksum-verified Ubuntu packages with persistence disabled. |
| `pnpm test:redis` | Passed all 14 memory and Redis contract cases against the same temporary Redis server. |
| `pnpm test:browser` and `pnpm probe:browser` | Passed standalone Core and Stage 1 loopback CORS regressions. |

The Rooms browser workflow uses isolated owner, guest, and rejected guest contexts. It verifies account-free guest entry, text in both directions, binary delivery, readiness, ping, reload/reconnect and another message, closing native peers, and inviting a replacement guest. Local results establish the workflow on one machine.

## Hosted checks and manual actions

Use the [Rooms deployment guide](../../examples/rooms-demo/README.md#deploy-one-vercel-project-with-upstash) to import one disposable Vercel project with `examples/rooms-demo` as the root. Enable workspace source access, use Node.js 24, connect one Upstash primary, and supply the owner verifier, guest key, Redis namespace and REST credentials, and exact HTTPS origin. Your test guest needs access to the same public origin without a Vercel sign-in.

Run the live browser workflow and negative checks with distinct browser contexts. Record request counts, Redis command usage, scrypt time, selected ICE paths, expiry, and authorization behavior across Function workers. The [feasibility runbook](../feasibility/README.md) also keeps the previous two-deployment cross-origin probe, external STUN, forced TURN, separate-network testing, and hosted HTTPS/WebSocket comparison open.

## Known limitations and readiness

- A reconnect replaces the peer connection and resets readiness. Application state synchronization and replay are the caller's responsibility.
- The demo stores guest access in the tab's same-origin session storage to support reload. It does not issue TURN credentials. The Core option accepts a deployment's existing short-lived ICE configuration.
- Rooms enforces authorization and expiry for the HTTP workflow. The two cooperating clients close their WebRTC sessions on leave or expiry.
- The Vercel config and browser build are prepared locally. Deployment protection, live Upstash REST consistency and latency, external ICE paths, and hosted usage remain unverified.

The local Stage 4 work passed. A real two-browser Vercel session is still required for the hosted exit check. Stage 5 work awaits explicit approval.
