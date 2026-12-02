# Stage 1 feasibility checks

The probe exchanges a fixed sample and uses a disposable token. The hosted fixture exercises Vercel Functions, Upstash's REST API, and a browser calling a second origin. It does not implement application signaling or production admission.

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
