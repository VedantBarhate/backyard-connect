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

1. Commit and push the workspace changes through your normal Git workflow. Import the repository into a disposable Vercel Hobby project. Set **Root Directory** to `examples/rooms-demo`, enable **Include source files outside of the Root Directory**, and select Node.js **24.x**. Use the Other framework preset. The checked-in `vercel.json` sets the build command and `dist` output. At the repository root, the install uses the pinned pnpm version and lockfile.
2. Attach a disposable Upstash Redis database in the Vercel Marketplace. Use a primary region with no separate read regions. Confirm that the deployment has `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. The adapter requires authoritative routing for reads and atomic commands.
3. Locally, run `pnpm build`, supply your disposable `BACKYARD_OWNER_PASSPHRASE` in the shell environment, then run `pnpm rooms:secrets`. Transfer the generated verifier and guest key into the project's server environment. Clear the local passphrase variable afterward. Keep the printed values out of logs, Git and chat.
4. Configure the following environment variables for the intended deployment. Set the origin before deploying or redeploy after choosing the hostname.

| Setting | Value |
| --- | --- |
| `BACKYARD_ROOMS_ORIGIN` | Exact public HTTPS origin, such as `https://your-project.vercel.app`, without a trailing slash. Use this same URL in both browsers. |
| `BACKYARD_OWNER_VERIFIER` | Generated passphrase verifier, copied literally. |
| `BACKYARD_GUEST_TOKEN_KEY` | Generated server-side key. Keep it stable across workers and deployments during testing. |
| `BACKYARD_REDIS_NAMESPACE` | Unique namespace for this deployment, using letters, digits, underscores or hyphens. |
| `UPSTASH_REDIS_REST_URL`, `UPSTASH_REDIS_REST_TOKEN` | Server-only Marketplace credentials. |
| `BACKYARD_ROOMS_STUN_URLS` | Optional comma-separated public STUN URLs for the browser build. Use only STUN URLs here. |

5. Give your guest access to the disposable test URL through the project's deployment protection settings. To verify the account-free guest flow, use a test URL that the guest can open without a Vercel sign-in. Give the guest the room invitation and keep the owner passphrase private.
6. Run the browser workflow above with two isolated contexts and an additional guest context. Confirm a third guest gets a room-occupied response, a used invitation cannot admit a new participant, reconnect resets readiness, and leave/close revokes guest access. Create an unused invitation and verify rejection after its default five-minute expiry. Check logs and usage for scrypt duration, setup request counts, Redis command volume, and cross-worker reads. Record the observed ICE candidate types and whether the peers were on separate networks.
7. You can also rerun the browser integration against that disposable deployment. Build the workspace, set `BACKYARD_ROOMS_TEST_ORIGIN` to the exact HTTPS origin and provide the owner passphrase through the environment. Run `pnpm test:rooms`. This creates and closes a real test room on the configured instance.

See the [feasibility runbook](../../docs/feasibility/README.md#stage-4-hosted-rooms) for remaining evidence. The demo has no TURN credential service. A calling application can supply short-lived TURN credentials through the Core peer options. [Vercel monorepo settings](https://vercel.com/docs/monorepos/monorepo-faq) · [Vercel Node Functions](https://vercel.com/docs/functions/runtimes/node-js) · [Upstash integration](https://vercel.com/marketplace/upstash)
