# Core backend primitives

The Node-only `@backyard-connect/core/server` entry point exposes `createBackend`, credential helpers, a fixed-window rate limiter, and the atomic storage interface. For development, use `createMemoryStore` from `@backyard-connect/memory`. Use `createRedisStore` from `@backyard-connect/redis` with a command client that routes `EVAL` to an authoritative Redis primary. `createRedisRestCommand` provides the HTTPS client for an operator-configured Upstash endpoint. The browser `@backyard-connect/core` can still be used on its own.

## Configure the service

Generate an owner passphrase verifier with `createPassphraseVerifier` and a deployment key with `createGuestTokenKey` in a trusted Node process. Store the outputs through an environment or secret manager. The passphrase verifier uses a random salt and scrypt at N=2^17, r=8, and p=1. Use a long, unique passphrase. A shared deployment needs the same verifier, guest key, namespace, and policy on each instance. See [.env.example](../.env.example) for the placeholder names. The app reads and injects these values when constructing the service.

```ts
import { createBackend } from '@backyard-connect/core/server';
import { createMemoryStore } from '@backyard-connect/memory';

const store = createMemoryStore();
const backend = createBackend({ store, ownerPassphraseVerifier, guestTokenKey });
```

Create the backend once per worker so its local KDF concurrency guard is shared. Dispose of the memory store during worker shutdown. For Redis, configure the application and Redis primary with synchronized clocks and give each independent deployment a distinct namespace or datastore. The adapter expects Redis 7-compatible Lua, `TIME`, and `SET PXAT`. TTL is measured in absolute epoch milliseconds.

## Session and room operations

| Operation | Behavior |
| --- | --- |
| `authenticateOwner` | Checks rate limits and verifies the passphrase. Returns an opaque token and its expiry. Owner sessions expire after 12 hours by default. |
| `requireOwner` and `logoutOwner` | Check the current session or delete it. Logouts stop requests that authorize afterward. An operation already authorized may finish. Replacing the owner verifier invalidates old sessions. |
| `createRoom`, `renewInvitation`, and `closeRoom` | Current owner sessions manage rooms in their deployment. Rooms default to 30 minutes. An unoccupied room can get a new invitation, which invalidates the previous one. Closing deletes the room and makes its credentials unusable. |
| `joinRoom` | Validates and rate-limits admission. One valid invitation reserves one guest seat. A new invitation defaults to five minutes and cannot outlive its room. |
| `getRoom` and `setReady` | Authenticate the caller as owner or that room's guest. Each caller writes only its own readiness. The returned room view contains no tokens or verifier data. |

Generate a fresh 32-byte random retry proof for each logical join and retain it until the response succeeds. On a browser, encode the bytes as unpadded base64url with prefix `br1_`. On Node, use `createAdmissionRetryProof()`. Retrying the same valid invitation and proof during the invitation window returns its existing guest token, even after a lost response. A different proof cannot claim a second seat. An admitted guest's bearer remains usable until the room closes or expires. Changing the deployment's guest key invalidates current guest tokens and exact retries. Affected rooms can be closed and recreated by their owner.

The underlying `reserveGuest` port is for trusted server callers that already have validated digests. Expose `joinRoom` at the admission boundary to apply validation and throttling. Pass `rateLimitSubject` from trusted request context. Accepting a client-selected subject would let callers evade per-subject limits. The fixed window begins at the first accepted attempt. Rejected attempts and storage conflicts do not extend the window.

Only digests or non-secret record data are persisted. The guest bearer is reproducible for an authorized retry through HMAC with the deployment key. The backend does not set cookies or define HTTP routes. The future HTTP layer must keep credentials out of URLs and logs, enforce HTTPS, use secure owner cookie and CSRF policies, bound request bodies before parsing, and map typed errors without exposing internal details.

## Verify storage

```sh
pnpm install --frozen-lockfile
pnpm check
```

The usual checks run the memory contract and mock only the provider's HTTP response. For the same contract against an actual disposable Redis primary, build the packages, set `BACKYARD_TEST_REDIS_URL` to its TCP connection URL, and run `pnpm test:redis`. This command fails when Redis configuration is absent. See the [hosted verification](feasibility/README.md#stage-3-storage-contract-on-upstash) steps for the REST path.

Regional Redis and hosted Redis can differ in replication and failover semantics. Use a primary-only routing configuration for authoritative reads and atomic mutations. Validate the exact configuration under concurrent connections before enabling it on a deployment. [Upstash consistency documentation](https://upstash.com/docs/redis/features/consistency)
