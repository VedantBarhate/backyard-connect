# Backyard Rooms demo

The demo runs one deployment for both peers. The owner signs in, creates a private room and shares the full invitation code. The guest opens the same site in a separate browser profile and enters the code. The two browsers exchange text and binary data over WebRTC after the instance relays the setup messages.

## Run locally

Install dependencies and supply `BACKYARD_OWNER_PASSPHRASE` through your local environment. Choose a disposable passphrase of at least 12 characters. This loopback-only demo uses the in-memory adapter by default.

```sh
pnpm install --frozen-lockfile
pnpm demo:rooms
```

Open the printed URL in two browser contexts. Sign in and create a room on the first. Paste its invitation on the second. Once both show **connected**, exchange a message and sample bytes, mark both peers ready, and try **Ping**. Reload the guest tab or choose **Reconnect** to renew the peer connection. Guest departure frees the guest seat. The owner can create a new invitation for the next guest. Owner departure closes the room.

The demo remembers a room in the tab's session storage. Its guest bearer stays on that origin. An application can instead keep guest access in memory and decide how to support page reloads. Owner credentials are sent by an HTTP-only cookie.

## Deploy one Vercel project with Upstash

1. Import your fork into Vercel. Choose `examples/rooms-demo` as the **Root Directory**, enable **Include source files outside of the Root Directory**, and select the **Other** preset and **Node.js 24.x**. Keep **Automatically expose System Environment Variables** enabled. The checked-in `vercel.json` sets the build command and output directory. [Vercel monorepo settings](https://vercel.com/docs/monorepo-support) · [Vercel system variables](https://vercel.com/docs/environment-variables/system-environment-variables)
2. Connect **Upstash for Redis** through Vercel Marketplace, using a primary region with no separate read regions. The adapter accepts the injected `KV_REST_API_URL` and `KV_REST_API_TOKEN` pair. A separately managed Upstash database can supply `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN` as server variables. [Upstash for Redis](https://vercel.com/marketplace/upstash/upstash-kv)
3. Add `BACKYARD_OWNER_PASSPHRASE` as a **Production** secret in the Vercel project. Use a passphrase of at least 12 characters. Deploy or redeploy, open the stable production domain, and sign in with that passphrase. The server sets the Redis namespace and prepares the credentials used by its workers.
4. In a second browser profile, open the same URL and join using the owner's invitation. To verify the account-free guest flow, use a test URL the guest can open without a Vercel sign-in.

Set `BACKYARD_ROOMS_ORIGIN` to an exact HTTPS origin when overriding the production domain or configuring a preview. Set `BACKYARD_REDIS_NAMESPACE` only when you need an explicit storage namespace. Existing deployments can continue using their `BACKYARD_OWNER_VERIFIER` and `BACKYARD_GUEST_TOKEN_KEY` pair. See the [SDK deployment guide](../../docs/sdk.md#deployment) for configuration precedence and rotation.

Hosted Rooms demo builds use Google's public STUN server at `stun:stun.l.google.com:19302` by default. Set `BACKYARD_ROOMS_STUN_URLS` only when using a different STUN server.

To rerun the hosted browser regression, build the workspace, set `BACKYARD_ROOMS_TEST_ORIGIN` to the exact HTTPS origin, and supply the disposable `BACKYARD_OWNER_PASSPHRASE` locally. Run `pnpm test:rooms`. This creates and closes a real test room.

See the [feasibility runbook](../../docs/feasibility/README.md#stage-4-hosted-rooms) for remaining evidence. To enable TURN, add [your Turnix token or Cloudflare key pair](../../docs/sdk.md#managed-turn) to this same Vercel project. A calling application can also configure its own ICE servers through the Core peer options. [Vercel monorepo settings](https://vercel.com/docs/monorepos/monorepo-faq) · [Vercel Node Functions](https://vercel.com/docs/functions/runtimes/node-js) · [Upstash integration](https://vercel.com/marketplace/upstash)
