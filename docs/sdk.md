# Backyard Connect SDK

## Install in an application repository

Use Node 24 and ES modules. Run these commands in the Backyard Connect checkout to make the local SDK archive.

```sh
pnpm install --frozen-lockfile
pnpm pack:sdk
```

From a separate application repository, run `npm install /absolute/path/to/backyard-connect/dist/backyard-connect-0.1.0-alpha.0.tgz`. To make the dependency reproducible from another machine, copy the archive into the application repository or its build context and install that relative file.

```sh
npm install ./backyard-connect-0.1.0-alpha.0.tgz
```

Type declarations are included. For TypeScript, use NodeNext resolution in Node applications or Bundler resolution in browser projects. Use the DOM library when type-checking browser code and `@types/node@24` for Node projects.

## Choose an entry point

| Subpath of `backyard-connect` | Runtime | API |
| --- | --- | --- |
| `/core` | Browser | `createPeer`, `PeerError`, `SignalMessage`, and shared session and signaling types |
| `/rooms` | Browser | `createRoomsClient`, `RoomsError`, Rooms options and session types |
| `/federation` | Browser | `createFederationClient`, `FederationError`, Federation options and Smart Room Code helpers |
| `/core/server` | Node | Backend, credential tools, rate limiter, storage contracts, and `BackendError` |
| `/rooms/server` | Node | `createRoomsHandler` |
| `/federation/server` | Node | `createFederationHandlers` |
| `/adapters/memory` | Node | `createMemoryStore` for local development |
| `/adapters/redis` | Node | `createRedisStore` and `createRedisRestCommand` |
| `/adapters/vercel/rooms` | Node | `createVercelRoomsHandler` |
| `/adapters/vercel/federation` | Node | `createVercelFederationHandlers` |

### Core

Construct one peer per browser and supply a signaling path that delivers only to the intended peer. Register both receivers before starting the initiating peer. With an application-supplied adapter, Core subscribes and delivers signals through the adapter. The application's signaling path owns authorization and delivery.

```ts
import { createPeer, type SignalingTransport } from 'backyard-connect/core';

export function setupPeer(signaling: SignalingTransport, initiator: boolean) {
  const peer = createPeer({ signaling });
  if (initiator) void peer.start().catch((error) => console.error(error));
  return peer;
}
```

See the [Core demo](../examples/basic-p2p/README.md) for manual signaling or the [minimal Core example](../examples/sdk/core.ts) for the explicit `onSignal` and `acceptSignal` API.

### Rooms

Create a client in each browser on the same origin. The owner signs in and creates the room. The guest provides the invitation code out of band and joins using their own client.

```ts
import { createRoomsClient } from 'backyard-connect/rooms';

const rooms = createRoomsClient();
const guest = await rooms.joinRoom(invitationCode);
guest.session.onMessage((message) => console.log(message.kind));
```

The owner uses `rooms.login(passphrase)` and `rooms.createRoom()`. The default endpoint is `/api/rooms`. Mount the Node handler there, or configure `endpoint` with a different same-origin path. See the [Rooms demo](../examples/rooms-demo/README.md).

### Federation

Run the browser client on both deployments. Each user signs in to their own deployment. The creator uses `createRoom()` and shares the Smart Room Code. The other user calls `joinRoom(code)` on their own site.

```ts
import { createFederationClient } from 'backyard-connect/federation';

const federation = createFederationClient({ trustedOrigins: ['https://counterpart.example.com'] });
await federation.login(localOwnerPassphrase);
const guest = await federation.joinRoom(smartRoomCode);
```

Mount the local handler at `/api/federation` and the peer handler at `/api/federation/peer`. The server requires a configured application ID, exact application version and explicit remote browser origin allowlist. Hosted Federation requires exact HTTPS DNS origins on the default port. Configure the browser allowlist as well. For development, opt into HTTP loopback explicitly in the browser and server factories. See the [Federation guide](federation.md).

### Shared session and errors

`ConnectedSession` exposes connection state, payload bounds, delivery modes, `send`, `onMessage`, `onStateChange`, `onError`, and `disconnect`. Event subscriptions return an unsubscribe callback. A successful `send` reports local buffer acceptance. Use application messages when you need receipt acknowledgement.

Rooms and Federation return a `RoomSession` with readiness, room updates, reconnect, leave, and ping. Handle rejected operations using the model's error class and its `code`, `status`, and optional `retryAfterMs`. Core `PeerError` and session error events expose a code and message. Node backend failures expose `BackendError.code`. Application-defined events and readiness policy are owned by the application. For ICE configuration, Core accepts `iceServers` and `iceTransportPolicy` directly. Rooms and Federation take them in their `peer` options.

## Deployment

The Node handlers take standard `Request` objects and return `Response` objects. Supply the Core backend and its store to your handler, and derive the rate-limit subject from trusted hosting metadata. See the [Node backend guide](backend.md) for storage and credential APIs.

The [Vercel templates](../templates/README.md) wire the same Node handlers to Upstash REST and take their configuration from server environment variables. Their exact origins are required. The Vercel adapter uses the platform's forwarded client address for rate limiting. Keep a configured Redis primary available to all workers for the instance.

| Environment variable | Value |
| --- | --- |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | REST URL and server-only token for the authoritative Upstash primary |
| `BACKYARD_REDIS_NAMESPACE` | Unique deployment namespace within the Redis store |
| `BACKYARD_OWNER_VERIFIER`, `BACKYARD_GUEST_TOKEN_KEY` | Generated secrets, stable across workers for a deployment |
| `BACKYARD_ROOMS_ORIGIN` | Rooms deployment's exact HTTPS origin |
| `BACKYARD_FEDERATION_ORIGIN` | Federation deployment's exact HTTPS origin |
| `BACKYARD_FEDERATION_ALLOWED_ORIGINS` | Comma-separated exact HTTPS origins of the permitted remote browser deployments |
| `BACKYARD_APPLICATION_ID`, `BACKYARD_APPLICATION_VERSION` | Matching app ID and exact version on compatible Federation deployments |

Supply `BACKYARD_OWNER_PASSPHRASE` in a trusted local environment and run `pnpm rooms:secrets` after the workspace build to generate the verifier and key. Treat the generated output as secret. Generate a separate verifier and key for each Federation instance. Keep all credentials out of the browser bundle, application repository, and build logs.

## Verify the packed SDK

```sh
pnpm build
pnpm exec playwright install chromium
pnpm test:sdk
```

With locally installed Chrome or Edge, set `BACKYARD_BROWSER_CHANNEL` to `chrome` or `msedge`. The suite packs the SDK, installs it using npm in three independent temporary applications outside the repository, verifies types and bundler boundaries, and connects browser peers. The Vercel template wrappers are exercised locally. [Live verification remains pending for Stage 7](feasibility/README.md).
