# Infrastructure feasibility checks

Live infrastructure verification is pending for Stage 7. This includes the Vercel and Upstash deployment, live cross-origin behavior, external STUN and TURN, and separate-network paths. Dedicated WebRTC control-channel evaluation and mailbox performance optimization are also deferred to Stage 7.

The Stage 1 probe exchanges a fixed sample and uses a disposable token. The hosted fixture exercises Vercel Functions, Upstash's REST API, and a browser calling a second origin. It does not implement application signaling or production admission.

## Local browser and ICE

Install the workspace dependencies first, then run:

```sh
pnpm exec playwright install chromium
pnpm probe:browser
```

With an installed browser, set `BACKYARD_BROWSER_CHANNEL` to `chrome` or `msedge` and skip the browser download. The script starts three ephemeral loopback origins, checks the CORS allowlist and invalid credential response in a real browser, then exchanges one text message between two isolated browser contexts using native WebRTC. It reports candidate types without printing SDP or credentials.

The default run uses host candidates on the same machine. For a forced-relay check, set `BACKYARD_ICE_POLICY=relay` and provide `BACKYARD_ICE_SERVERS` as a JSON array of WebRTC ICE server objects. For example, with placeholders:

```json
[{"urls":"turn:turn.example:3478","username":"DISPOSABLE_USERNAME","credential":"DISPOSABLE_CREDENTIAL"}]
```

Supply genuine short-lived TURN credentials locally through your shell or secret manager. Run `pnpm probe:browser` again and expect `relay / relay`. Remove the environment variables afterward. A success on one machine demonstrates relay routing under that configuration. Cross-network reliability requires testing two networks.

## Vercel Hobby and Upstash

Use two disposable Vercel Hobby projects for personal testing. Configure both to use `docs/feasibility/vercel-probe` as the project root with the Other framework preset. You can also deploy that folder with the [Vercel CLI](https://vercel.com/docs/cli/deploy) from two separate local copies, one linked to each project. Use HTTPS origins reachable by the test browser.

1. Deploy project B as the probe's browser UI. Note its exact HTTPS origin, with no trailing slash.
2. In project A, attach a disposable Upstash Redis database using the [Marketplace integration](https://vercel.com/marketplace/upstash). Confirm the intended plan and verify that A has `UPSTASH_REDIS_REST_URL` and `UPSTASH_REDIS_REST_TOKEN`. B needs no Redis credentials.
3. In A, set `PROBE_ORIGIN` to B's origin and `PROBE_TOKEN` to a fresh random base64url token. Generate one locally with `node -e "console.log(require('node:crypto').randomBytes(32).toString('base64url'))"`. Put the value in Vercel's environment settings and redeploy A.
4. Open B in a clean browser tab. Enter A's HTTPS origin and the disposable token. Expect invalid credential `401`, concurrent publishes `201` and `409`, a successful read with the fixed sample, and `404` after the 30-second Redis expiry. The page shows request time and poll count. A duplicate publish within the TTL should return `409`.
5. From another browser origin you control, attempt the same request, or check the preflight with `curl -i -X OPTIONS -H "Origin: https://unconfigured.example" -H "Access-Control-Request-Method: POST" -H "Access-Control-Request-Headers: authorization" https://MAILBOX_ORIGIN/api/mailbox`. Expect `403` and no allow-origin header; a browser should block the request. Record the Vercel plan, browser version, deployment regions, HTTP outcomes, request count, and Redis command usage. Keep the tokens out of the record.
6. Remove the disposable deployments, database, and tokens when finished. The probe token is reusable after the fixed record expires. This tests a single atomic `SET NX EX` and key expiration. Production one-time admission also needs invitation expiry, one-time consumption across retries, and atomic guest-seat reservation.

Vercel now supports WebSockets on Functions subject to their limits and pricing. The HTTPS probe keeps the first comparison small and measures the usage baseline for short-lived signaling. [Vercel WebSocket release](https://vercel.com/changelog/websocket-support-is-now-generally-available) · [Vercel Hobby plan](https://vercel.com/docs/plans/hobby) · [Upstash REST API](https://upstash.com/docs/redis/features/restapi)

## Stage 3 storage contract on Upstash

1. Attach a disposable database with a primary region and no separate read regions. Confirm that the test clients target the same primary routing configuration intended for deployment.
2. In a trusted shell, supply the database HTTPS endpoint and a temporary REST credential as `BACKYARD_TEST_REDIS_REST_URL` and `BACKYARD_TEST_REDIS_REST_TOKEN`. Leave `BACKYARD_TEST_REDIS_URL` unset so the suite selects REST. Use a test database with no application data.
3. Run `pnpm build` and `pnpm test:redis`. Two independent command clients must observe the same owner-session writes and revocations. Verify one winner under eight competing attempts, exact retry after a lost response, rejection of expired commands, room TTL, and readiness updates. Record the results, provider region, latency, and command usage without credentials.
4. Once the backend is integrated into authorized Vercel Functions, repeat the owner/session visibility, concurrent join, readiness, expiry, and logout checks across separate function workers. Confirm results after a cold start. Record this separately from direct REST contract results.
5. Remove test credentials and disposable resources when finished. The test suite uses random namespaces and expiring records.

Upstash documents eventual consistency and separate read regions. Verify immediate visibility after writes and revocations across independent clients. Do not use a replica path that returns stale authorization records. [Upstash consistency](https://upstash.com/docs/redis/features/consistency) · [Upstash read regions](https://upstash.com/docs/redis/features/globaldatabase)

## Stage 4 hosted Rooms

Use the [Rooms deployment guide](../../examples/rooms-demo/README.md#deploy-one-vercel-project-with-upstash) for a single Vercel project and one Upstash primary. The same browser suite can target a disposable HTTPS instance. Record two independent browser contexts, owner login, guest access without a Vercel account, one guest seat, expired and replayed invitations, text and binary exchange, readiness, reconnect, and leave.

Record deployment region, scrypt timing, ICE candidate types and network conditions, setup API request counts, and Redis command volume. Validate revocation across separate workers, any deployment-protection impact, and the local-versus-hosted differences. These hosted checks and the previous cross-origin, external STUN, forced TURN and cross-network checks remain pending.

## Stage 5 hosted Federation

Pending for Stage 7. Run A and B on independent HTTPS origins with separate configured owner credentials, keys, and Upstash stores. Configure reciprocal exact origins on the browser and server. Verify both users sign in locally, remain on their own sites, and exchange data after browser-direct CORS admission and signaling. Check preflight, credential omission, compatibility and expired/incompatible invites, cross-worker authorization and recovery, and the selected ICE paths across different networks. See the [Federation guide](../federation.md).

## Stage 6 deployment templates

The SDK tarball and Vercel wrappers are exercised locally. During Stage 7, deploy fresh external applications based on the [Rooms and Federation templates](../../templates/README.md), using the packed SDK in each project's build context. Verify route resolution, managed configuration, cold starts, and Redis-backed authorization across workers. For Federation, use two independent deployments and Upstash stores and check preflight, remote admission, and browser signaling. The template installation and local stub checks leave all hosted, external ICE, and separate-network verification pending.
