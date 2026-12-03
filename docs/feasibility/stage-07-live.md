# Stage 7 live verification

Use disposable projects, test users, Redis stores, and TURN credentials. Record browser/version, network pair, server and database regions, timings, response codes, and ICE types. Keep passphrases, invitation codes, bearer tokens, raw signaling, and relay credentials out of screenshots and logs.

## 1. Prepare the three test apps

1. Create two Vercel projects for Federation, A and B. Note the stable HTTPS production domain of each app. Create a third project for Rooms, or reuse one of the projects after the single-deployment test. Use a production domain a guest can open without a Vercel account. [Vercel deployment protection](https://vercel.com/docs/deployment-protection)
2. Run the commands below from the Backyard Connect checkout. Replace the example Federation origins with the actual exact origins, without trailing slashes. To add a public STUN server to the test app browsers, set `BACKYARD_ROOMS_STUN_URLS` before running the preparation command.

   ```powershell
   pnpm install --frozen-lockfile
   pnpm pack:sdk
   node docs/feasibility/prepare-vercel.mjs https://YOUR-A.vercel.app https://YOUR-B.vercel.app
   ```

3. Use the corresponding folder in `dist/stage-07` as the project root when deploying. Each contains the static browser app, the Node API routes, and the SDK tarball. The three folders are `rooms`, `federation-a`, and `federation-b`. Use the Other framework preset and Node 24. For a local-directory deployment, run `vercel --prod` from each folder and link it to the correct disposable project. [Vercel CLI deployment](https://vercel.com/docs/cli/deploy)
4. For a fresh Rooms verification, keep Vercel system environment variables enabled, connect Upstash through Vercel Marketplace, and set only `BACKYARD_OWNER_PASSPHRASE` manually in Production. Open the stable production domain and sign in after deploying. The original explicit-variable workflow is still usable.
5. For Federation A and B, configure the variables in their `.env.example`. Run `pnpm rooms:secrets` with a different locally supplied `BACKYARD_OWNER_PASSPHRASE` for each and save the resulting verifier and key as server secrets. Assign independent Upstash stores and namespaces. Use matching app IDs and versions, each project's stable production origin, and reciprocal origin allowlists. [SDK environment variables](../sdk.md#deployment) · [Vercel environment variables](https://vercel.com/docs/environment-variables)

## 2. Verify the provider and application flows

| Check | Steps | Evidence to keep |
| --- | --- | --- |
| Hosted Redis contract | Set `BACKYARD_TEST_REDIS_REST_URL` and `BACKYARD_TEST_REDIS_REST_TOKEN` locally for a disposable primary. Remove `BACKYARD_TEST_REDIS_URL` from the shell. Run `pnpm test:redis`. Repeat against the independent store used by the second Federation app. | All 14 cases pass per invocation, including seven Redis cases. Keep store region, consistency configuration, and the test summary. [Upstash consistency](https://upstash.com/docs/redis/features/consistency) |
| Hosted Rooms | Open the Rooms origin on two devices. Sign in only on the owner device, create an invitation, then join as a guest from a clean browser on the second device. Exchange text and binary in both directions. Set ready, reload the guest, reconnect and send again. Try a third participant, then reuse the old invite from a clean profile after leave. Test an unused invitation again after its five-minute expiry. | Both devices connect, readiness changes are visible, reload recovers, and invalid, occupied, reused and expired attempts are rejected. The guest can use a clean profile without provider login. |
| Hosted Rooms regression | With the local test checkout built, set `BACKYARD_ROOMS_TEST_ORIGIN` to the exact HTTPS origin and supply its disposable `BACKYARD_OWNER_PASSPHRASE` locally. Run `pnpm test:rooms`. | Test summary, selected ICE pair, HTTP outcomes, and observed limits. |
| Hosted Federation | Sign in on A and B with their respective passwords. Create on A and paste the Smart Room Code on B. Exchange payloads, set ready, reload B, and leave. Repeat with A and B reversed. Try a clean third browser and expired or reused invitations. In a disposable deployment, configure B with a different application version to check incompatibility, then restore and confirm that the original still-valid invitation works. | Each browser stays on its own origin. CORS peer calls go directly from the joining browser to the creator with a scoped bearer for subsequent signaling and without its local session cookie. Record status and header presence only. The version mismatch leaves the invitation usable. |
| Hosted CORS and Redis across workers | For Federation's peer route, inspect an allowlisted preflight and a probe from an unlisted origin you control. Repeat concurrent join, logout and stale-session requests and record the test-only `X-Backyard-Test-Worker` header to distinguish instances of the same route. Record `Server-Timing` for handler time. | Allowed preflight responds `204` with exactly the permitted origin. Unlisted preflight responds `403` with no access grant. Check reservation, revocation and readiness across confirmed distinct workers. Keep this row pending if worker independence cannot be established. |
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

## 4. Capture usage and shut down

1. For each hosted workflow, record the setup duration, action counts and response sizes from the Network panel. Read Redis command counts and function timings from the two provider dashboards for the matching window. Repeat after the app is idle and after deployment if checking cold-start behavior. Record whether a measurement was cold, warm or inconclusive.
2. With the same disposable Upstash credentials from step 2, optionally run `node tests/stage-07-mailbox.mjs` locally for repeatable REST command and payload accounting. This pairs a loopback application with hosted storage. Hosted Function latency comes from the deployed checks.
3. Add the sanitized results to the [Stage 7 report](../stages/stage-07-report.md). Remove the disposable projects, stores and credentials after all evidence is collected.
