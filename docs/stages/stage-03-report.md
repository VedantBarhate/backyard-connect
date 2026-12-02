# Stage 3 implementation report

**Date** 2026-12-03

**Status** The Node backend primitives and both adapters are implemented. Local verification passed with native Redis. Hosted verification remains pending.

## Implementation completed

- Added passphrase verifier creation and verification with salted scrypt, bounded input, constant-time comparison, and a per-worker KDF concurrency guard.
- Added expiring, revocable owner sessions and independently scoped invitation, retry-proof, and guest credentials. The service persists digests and non-secret record data.
- Added room creation, owner-only invitation renewal and close, expiry, atomic reservation of one guest seat, and independent owner and guest readiness. An exact retry during the invitation window recovers the same guest bearer after a lost response. A distinct retry proof cannot claim a second seat.
- Added shared fixed-window rate limiting with atomic counters. Owner login uses per-subject and deployment-wide limits. Guest admission uses a per-subject limit.
- Added separate Node-only memory and Redis adapters and an HTTPS REST command client for Upstash. The Core browser import and demo remain usable without a backend or datastore.

## Files created or modified

| Area | Files |
| --- | --- |
| Core | Updated `packages/core/src/server.ts` and `packages/core/tsconfig.json`. Added `server-backend.ts`, `server-credentials.ts`, `server-rate-limit.ts`, and `server-storage.ts` under `packages/core/src`. |
| Adapters | Added `package.json`, `tsconfig.json`, and `src/index.ts` for both `adapters/memory` and `adapters/redis`. |
| Build and CI | Updated `package.json`, `pnpm-lock.yaml`, `pnpm-workspace.yaml`, `tsconfig.json`, `eslint.config.mjs`, and `.github/workflows/ci.yml`. Added a Redis service job to run the shared contract. |
| Tests | Added `tests/backend.test.ts`, `tests/server-helpers.test.ts`, and `tests/require-redis.mjs`. Extended `tests/browser-exports.ts` to verify that the Node-only adapters cannot be imported from the browser configuration. |
| Docs and configuration | Added `.env.example`, `docs/backend.md`, and this report. Updated `README.md`, `ARCHITECTURE.md`, `PROGRESS.md`, and `docs/feasibility/README.md`. |

## Technical decisions

| Decision | Reasoning |
| --- | --- |
| Node scrypt at N=2^17, r=8, p=1 | Uses the existing Node runtime with a random salt per verifier. Bounds the amount of untrusted input and guards worker memory against concurrent derivations. Measure KDF timing and memory before relying on it in hosted Functions. [OWASP password storage guidance](https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html) |
| Opaque and distinct credentials | Owner sessions, invitations and retry proofs use secure random values. Guest bearers are derived with HMAC using a deployment key so the service can reproduce the same credential for an authorized retry without storing the bearer. Owner logout deletes its session record. |
| One versioned record per room | Invitation consumption, guest seat reservation and readiness use the same compare-exchange boundary, which prevents overlapping writes from losing either seat's state. Random revisions prevent stale writes even after the application state returns to an earlier value. |
| Deadline at commit | Storage enforces expiry in addition to the service's logical check. A slow admission cannot commit after its invitation deadline. Redis uses a single-key Lua compare-exchange with its own `TIME` and `SET PXAT`. Read and write requests must use authoritative routing. [Redis script semantics](https://redis.io/docs/latest/develop/programmability/eval-intro/) · [Redis expiration](https://redis.io/docs/latest/commands/set/) |
| Shared contract, separate adapters | Application rules run once in Core. Memory uses process-local atomic replacement and timed cleanup. Redis provides the same interface across process boundaries. The adapter retries only confirmed conflicts through Core and surfaces unknown write outcomes so callers can apply operation-specific retry rules. |
| Fixed-window throttling and scoped exports | Atomic counters are reusable without a provider-specific limiter. Stage 4 must derive rate-limit subjects from trusted request context. Browser and Node imports remain independent. |

## Tests and results

Executed on Windows with Node.js 24.13.0 and pnpm 10.28.2.

| Command | Result |
| --- | --- |
| `pnpm install --frozen-lockfile` | Passed after adding the adapter workspaces and development dependencies. |
| `pnpm check` | Passed lint, all four package builds, Node and browser type checks, and **24 tests**. The seven Redis contract cases are opt-in when Redis configuration is absent. |
| `pnpm test:redis` | Passed **14 tests** against memory and local Redis 7.4.12. The Redis half used two independent TCP clients connected to a standalone primary on loopback. |
| `pnpm test:browser` | Passed in headless Chrome. The manual demo and custom signaling flows delivered data, measured ping, and closed both native peer connections. The local pairs selected host/host ICE. |
| `pnpm probe:browser` | Passed the previous loopback CORS and native WebRTC probe. |

The shared contract tests cover authoritative cross-client reads, atomic conflict handling, expired commit deadlines, physical key expiry, owner login and logout, credential expiry, exactly one winner from eight concurrent joins, replay, lost-response recovery, authorization and readiness isolation, and atomic rate limits. Additional tests cover salted Unicode passphrases and REST request and error handling with mocked provider replies.

Redis 7.4.12 ran in Ubuntu under WSL from a checksum-verified official release, with persistence disabled. This exercised the actual Lua mutations and expiry behavior on a Redis server. The test made no provider requests. REST response handling was covered separately by fixture tests. [Redis release checksums](https://github.com/redis/redis-hashes/blob/master/README)

## Infrastructure feasibility and pending checks

| Check | Evidence still needed |
| --- | --- |
| Upstash REST and serverless storage | Run the Stage 3 contract against disposable Upstash using independent REST clients. Verify Marketplace provisioning, credential injection, script and TTL behavior, immediate visibility of writes and revocations, concurrent admission, and command usage. Repeat against separate authorized serverless instances after the backend is integrated. |
| Vercel Hobby and signaling | Deploy the existing HTTPS mailbox probe and measure timing, request counts and provider usage. Hosted WebSocket comparison remains open. Verify the server-side scrypt cost under the Functions deployment configuration. |
| Cross-origin signaling | Run the Stage 1 probe across distinct deployed HTTPS origins and record preflight, credentials, and deployment-protection behavior. Production policy for independent remote origins remains open. |
| STUN, TURN, and separate networks | Validate external STUN, forced relay with short-lived TURN credentials, and actual peer connections across different networks. |

Redis tests are specific to their execution environment. Upstash documents eventual consistency under its replication model. Read replica routing or failover that can lose acknowledged writes remains a deployment concern. The live Upstash and Vercel checks in the [feasibility runbook](../feasibility/README.md) remain pending. [Upstash consistency](https://upstash.com/docs/redis/features/consistency)

## Known limitations and manual actions

- Bind each deployment to a consistent set of server secrets and a namespace. The [backend guide](../backend.md) describes defaults and key rotation. Clock synchronization and authoritative Redis routing are integration requirements.
- The service authorizes an owner operation once. Logout or verifier rotation prevents subsequent authorization. Previously authorized work may finish. Cookie, CSRF, request-body and transport policies belong to the HTTP integration.
- Review and commit the changes when ready, then inspect the Redis and browser CI jobs. To complete the hosted checks, follow the [Upstash contract instructions](../feasibility/README.md#stage-3-storage-contract-on-upstash) and the existing [Vercel and ICE instructions](../feasibility/README.md).

## Readiness for Stage 4

The backend interface is ready for Stage 4 Rooms integration. The hosted-storage portion of verification remains open and must be recorded before claiming deployed correctness. Stage 4 awaits explicit approval.
