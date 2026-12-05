# Backyard Connect SDK

## Install in an application repository

Use Node.js 24 and ES modules. Install the SDK in the repository for the app you are building.

### Build from source

Run these commands in the Backyard Connect checkout.

```sh
pnpm install --frozen-lockfile
pnpm pack:sdk
```

The archive is written to `dist/`. Copy it into your application repository and run the install there.

```sh
npm install ./backyard-connect-0.1.0-alpha.0.tgz
```

### Install a GitHub Release asset

When a release provides an SDK archive, download the versioned `backyard-connect-*.tgz` asset and install it with the same command using its filename. Use the SDK asset listed under the release, since GitHub's automatic source archives contain the repository source. Commit the application dependency and lockfile. If your dependency uses a relative file, include the `.tgz` in the app's build context.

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

const federation = createFederationClient();
await federation.login(localOwnerPassphrase);
const guest = await federation.joinRoom(smartRoomCode);
```

Mount the local handler at `/api/federation` and the peer handler at `/api/federation/peer`. The server requires a configured application ID and exact application version. Hosted Federation requires exact HTTPS DNS origins on the default port. The invite determines where the browser connects, and the creator binds the guest session to the origin that successfully joined. To restrict pairing to known websites, set the optional `trustedOrigins` and `allowedRemoteOrigins` lists. For development, opt into HTTP loopback explicitly in the browser and server factories. See the [Federation guide](federation.md).

### Shared session and errors

`ConnectedSession` exposes connection state, payload bounds, delivery modes, `send`, `onMessage`, `onStateChange`, `onError`, and `disconnect`. Event subscriptions return an unsubscribe callback. A successful `send` reports local buffer acceptance. Use application messages when you need receipt acknowledgement.

Rooms and Federation return a `RoomSession` with readiness, room updates, reconnect, leave, and ping. Handle rejected operations using the model's error class and its `code`, `status`, and optional `retryAfterMs`. Core `PeerError` and session error events expose a code and message. Node backend failures expose `BackendError.code`. Application-defined events and readiness policy are owned by the application. For ICE configuration, Core accepts `iceServers` and `iceTransportPolicy` directly. Rooms and Federation take them in their `peer` options.

## Deployment

The Node handlers take standard `Request` objects and return `Response` objects. Supply the Core backend and its store to your handler, and derive the rate-limit subject from trusted hosting metadata. See the [Node backend guide](backend.md) for storage and credential APIs.

The [Vercel templates](../templates/README.md) wire the Node handlers to Upstash REST. The [self-hosting guide](self-hosting.md) describes what to put in your app's README so players can fork and deploy it. The Vercel adapter uses the platform's forwarded client address for rate limiting. Keep a configured Redis primary available to all workers for the instance.

### Rooms on Vercel

Connect an Upstash database in Vercel Marketplace and add `BACKYARD_OWNER_PASSPHRASE` as a server-only Production secret. Use at least 12 characters. With Vercel's system environment variables enabled, the stable production domain supplies the exact origin and the project ID supplies the default namespace. The adapter prepares a scrypt verifier and a guest key consistently across workers. [Vercel system variables](https://vercel.com/docs/environment-variables/system-environment-variables) · [Upstash Marketplace integration](https://vercel.com/marketplace/upstash/upstash-kv)

| Optional setting | Use |
| --- | --- |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Set the complete pair for a separately managed Redis database. It takes precedence over the Marketplace `KV_REST_API_URL` and `KV_REST_API_TOKEN` pair. |
| `BACKYARD_ROOMS_ORIGIN` | Override the exact HTTPS origin. Required for previews or when the production domain is unavailable. |
| `BACKYARD_REDIS_NAMESPACE` | Override the project-specific Redis namespace. Keep the existing value when continuing to use an existing database namespace. |
| `BACKYARD_OWNER_VERIFIER`, `BACKYARD_GUEST_TOKEN_KEY` | Set both to retain the explicit credential mode. This pair takes precedence over `BACKYARD_OWNER_PASSPHRASE`. |

The simplified mode derives its stable verifier salt and guest key from the server-only Redis token and deployment scope. Rotating the Redis token in this mode invalidates owner and guest sessions. Changing the passphrase invalidates owner sessions. To switch an existing deployment to the simplified mode, set the passphrase and remove both explicit credential variables, then redeploy and have both participants sign in or join again. Keep application credentials and Redis tokens out of browser bundles, Git, and logs.

### Managed TURN

Choose a TURN provider for each hosting project. Add its credentials as server-only **Production** environment variables to the existing Vercel project, then redeploy.

**Turnix.** In the [Turnix dashboard](https://turnix.io/signup), create a project, then use **API Tokens** to create a project token. Set `TURNIX_API_TOKEN` to that value. Turnix chooses from the regions available to your plan based on the request from Vercel. [Turnix setup](https://turnix.io/docs/getting-started/quickstart) [Turnix regions](https://turnix.io/docs/concepts/regions)

**Cloudflare.** Create a TURN key in the Cloudflare Realtime dashboard and set both `CLOUDFLARE_TURN_KEY_ID` and `CLOUDFLARE_TURN_KEY_SECRET`. [Cloudflare TURN credentials](https://developers.cloudflare.com/realtime/turn/generate-credentials/)

For Rooms, configure the single host project. For Federation, each person configures their own project if they want to create TURN-enabled rooms. The creator's server requests 30-minute TURN credentials for both players. The server keeps the long-lived token private, and the browsers receive only the temporary UDP and TLS routes. Direct STUN remains available. When a Turnix token is set, the adapter chooses Turnix. Leave all provider variables unset for STUN-only deployments. Custom ICE servers remain available through the Core, Rooms and Federation peer options.

### Federation on Vercel

The [prepared test demos](feasibility/stage-07-live.md#1-prepare-the-three-test-apps) supply the app ID and app version and use invite-based admission. For your own application, supply those values in its server configuration or use the Production environment variables below.

Connect each project to its own Upstash database through Vercel Marketplace. Keep Vercel system environment variables enabled so the adapter can use the stable Production origin and project-specific namespace. Configure these Production variables on each project:

| Setting | Value |
| --- | --- |
| `BACKYARD_OWNER_PASSPHRASE` | An owner passphrase of at least 12 characters. Use a different one per project. |
| `BACKYARD_FEDERATION_ALLOWED_ORIGINS` | Optional comma-separated list of exact HTTPS peer origins. Leave it unset to accept a valid invitation from a compatible deployment. For restricted deployments, set the matching destination list in your browser client. |
| `BACKYARD_APPLICATION_ID`, `BACKYARD_APPLICATION_VERSION` | The same application ID and exact version on both projects. |

Federation accepts the same Redis and explicit-credential overrides as Rooms. Use `BACKYARD_FEDERATION_ORIGIN` for an exact HTTPS origin override or a preview. Existing deployments can retain their explicit namespace, verifier and key. In the simplified mode, changing the passphrase invalidates owner sessions and rotating the Redis token invalidates both owner and guest sessions.

## Verify the packed SDK

```sh
pnpm build
pnpm exec playwright install chromium
pnpm test:sdk
```

With locally installed Chrome or Edge, set `BACKYARD_BROWSER_CHANNEL` to `chrome` or `msedge`. The suite packs the SDK, installs it using npm in three independent temporary applications outside the repository, verifies types and bundler boundaries, and connects browser peers. The Vercel template wrappers are exercised locally. See the [Stage 7 report](stages/stage-07-report.md) for live verification of the hosted demos and the checks that were skipped.
