# Stage 7 live verification

Use disposable projects, test users, Redis stores, and TURN credentials. Record browser/version, network pair, server and database regions, timings, response codes, and ICE types. Keep passphrases, invitation codes, bearer tokens, raw signaling, and relay credentials out of screenshots and logs.

## 1. Prepare the three test apps

1. Commit and push the latest code, then sync any GitHub forks to that commit. Import the same source into two Vercel projects, A and B. For each project set **Root Directory** to `examples/federation-demo`, use the **Other** preset and Node.js **24.x**, and enable **Include source files outside of the Root Directory**. Keep Vercel system environment variables enabled. For a separate Rooms check, use `examples/rooms-demo`. [Vercel GitHub deployments](https://vercel.com/docs/git/vercel-for-github) · [Workspaces on Vercel](https://vercel.com/docs/monorepos/monorepo-faq)
2. Connect a separate Upstash database to each Federation project in Vercel Marketplace. Set a different `BACKYARD_OWNER_PASSPHRASE` on each project in Production. The Federation demo provides its own app ID and version and learns peer domains from invitations. [Federation demo setup](../federation.md#deploy-the-federation-demo-on-vercel)
3. Deploy or redeploy both projects. Use each stable production domain for its owner login. For the Rooms deployment, make sure the test guest can open its stable production domain without a Vercel account. [Vercel deployment protection](https://vercel.com/docs/deployment-protection)

### Optional CLI fixtures for worker and timing evidence

Run these commands from the checkout. Both hosted demos use the default public STUN server. You can override it using `BACKYARD_ROOMS_STUN_URLS` or `BACKYARD_FEDERATION_STUN_URLS`.

```powershell
pnpm install --frozen-lockfile
pnpm pack:sdk
node docs/feasibility/prepare-vercel.mjs
```

Deploy from the standalone folders `dist/stage-07/rooms`, `dist/stage-07/federation-a`, and `dist/stage-07/federation-b` using separate disposable projects. The fixtures include the browser assets, SDK tarball, and test-only response headers for worker identity and handler time. Use the same environment and storage settings as the corresponding GitHub deployment. [Vercel CLI deployment](https://vercel.com/docs/cli/deploy)

## 2. Verify the provider and application flows

| Check | Steps | Evidence to keep |
| --- | --- | --- |
| Hosted Redis contract | Set `BACKYARD_TEST_REDIS_REST_URL` and `BACKYARD_TEST_REDIS_REST_TOKEN` locally for a disposable primary. Remove `BACKYARD_TEST_REDIS_URL` from the shell. Run `pnpm test:redis`. Repeat against the independent store used by the second Federation app. | All 14 cases pass per invocation, including seven Redis cases. Keep store region, consistency configuration, and the test summary. [Upstash consistency](https://upstash.com/docs/redis/features/consistency) |
| Hosted Rooms | Open the Rooms origin on two devices. Sign in only on the owner device, create an invitation, then join as a guest from a clean browser on the second device. Exchange text and binary in both directions. Set ready, reload the guest, reconnect and send again. Try a third participant, then reuse the old invite from a clean profile after leave. Test an unused invitation again after its five-minute expiry. | Both devices connect, readiness changes are visible, reload recovers, and invalid, occupied, reused and expired attempts are rejected. The guest can use a clean profile without provider login. |
| Hosted Rooms regression | With the local test checkout built, set `BACKYARD_ROOMS_TEST_ORIGIN` to the exact HTTPS origin and supply its disposable `BACKYARD_OWNER_PASSPHRASE` locally. Run `pnpm test:rooms`. | Test summary, selected ICE pair, HTTP outcomes, and observed limits. |
| Hosted Federation | Sign in on A and B with their respective passwords. Create on A and paste the Smart Room Code on B. Exchange payloads, set ready, reload B, and leave. Repeat with A and B reversed. Try a clean third browser and expired or reused invitations. In a disposable deployment, configure B with a different application version to check incompatibility, then restore and confirm that the original still-valid invitation works. | Each browser stays on its own origin. CORS peer calls go directly from the joining browser to the creator with a scoped bearer for subsequent signaling and without its local session cookie. Record status and header presence only. The version mismatch leaves the invitation usable. |
| Hosted CORS and Redis across workers | Inspect a valid HTTPS peer preflight and try a request without a valid invite. After admission, test use of the guest token from a different origin you control. Repeat concurrent join, logout and stale-session requests and record the test-only `X-Backyard-Test-Worker` header to distinguish instances of the same route. Record `Server-Timing` for handler time. | Valid preflight responds `204` with exactly the asking origin and no cookie access. Invalid invites fail. The guest session works from the admitted origin and is rejected from another origin. Confirm reservation, revocation and readiness across distinct workers. |
| Separate networks and real browsers | Put one device on Wi-Fi and the other on mobile data or a different network. Repeat Rooms and Federation joins and reconnects. If available, include Safari on a Mac or iPhone. Repeat with the devices swapped. | Device/browser versions, network pair, both directions of payload flow, reconnect and selected candidate types. A same-host browser pair verifies only same-host compatibility. |

To run the original Stage 1 hosted provider fixture as well, use the [two-origin probe instructions](README.md#vercel-hobby-and-upstash).

## 3. Verify external ICE paths

1. For STUN gathering, open a shell with Chrome available, substitute the public server you intend to use, and run the probe. Expect an `srflx` candidate when each browser acts as offerer. The selected same-host path may still be `host / host`.

   ```powershell
   $env:BACKYARD_BROWSER_CHANNEL='chrome'
   $env:BACKYARD_ICE_SERVERS='[{"urls":"stun:stun.l.google.com:19302"}]'
   $env:BACKYARD_ICE_REQUIRE_SRFLX='1'
   pnpm probe:browser
   Remove-Item Env:BACKYARD_ICE_REQUIRE_SRFLX
   ```

2. For forced relay, set `BACKYARD_ICE_POLICY=relay` and provide a disposable TURN URI and credentials in `BACKYARD_ICE_SERVERS`. Run `pnpm probe:browser`. Verify that the sample is delivered and the selected pair is `relay / relay`. Repeat using TCP or a TLS TURN URI if supported by your provider and relevant to the network. See the [ICE configuration example](README.md#local-browser-and-ice).
3. Record which tests used relay and which actually ran across devices and networks. A one-machine TURN check verifies the configured relay path. Cross-network application behavior is covered by the device runs above. Remove the ICE variables and revoke temporary TURN credentials when finished.

## 4. Verify the HTTPS application fallback

1. Redeploy the updated Rooms demo and both updated Federation demos using their existing production settings and Upstash links. Start a new room in the production domain. Use Wi-Fi on one device and mobile data or another network on the other. Keep both pages in the foreground.
2. Start with Rooms. Join the invitation and wait for the connection to settle. Record the transport shown beside Connection. `HTTPS relay` verifies use of the fallback when payloads also arrive. `WebRTC` verifies the direct workflow for this network pair and leaves the fallback check open.
3. If HTTPS relay is selected, send text and sample bytes both ways, ping, mark both seats ready, reload the guest, and send again. Record the approximate setup time, ping and the transport after reload. Repeat with Federation and note which deployment created the room. Capture counts and timings only. Relay request bodies contain application data.
4. If you only see WebRTC, repeat on the network pair that previously failed. A forced browser test can exercise the relay locally with `pnpm test:relay` after `pnpm build`. Record forced local results separately from the live network pair and the external TURN probe.

## 5. Capture usage and shut down

1. For each hosted workflow, record the setup duration, action counts and response sizes from the Network panel. Read Redis command counts and function timings from the two provider dashboards for the matching window. Repeat after the app is idle and after deployment if checking cold-start behavior. Record whether a measurement was cold, warm or inconclusive.
2. With the same disposable Upstash credentials from step 2, optionally run `node tests/stage-07-mailbox.mjs` locally for repeatable REST command and payload accounting. This pairs a loopback application with hosted storage. Hosted Function latency comes from the deployed checks.
3. Add the sanitized results to the [Stage 7 report](../stages/stage-07-report.md). Remove the disposable projects, stores and credentials after all evidence is collected.
