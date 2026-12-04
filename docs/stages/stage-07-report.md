# Stage 7 security, reliability and infrastructure verification

**Date** 2026-12-03

**Status** In progress. Release readiness is blocked on the pending mandatory checks below.

## Security review and fixes

- The initial pnpm advisory scan found one critical, one high and three moderate advisories. The high finding affected the runtime Zod validator. The others affected Vitest and its development tooling. Updated Zod from 4.3.6 to 4.6.6 throughout the workspace and packed SDK, and Vitest from 4.0.18 to 4.1.12. The updated lockfile audit returned no known vulnerabilities. [Zod advisory](https://github.com/advisories/GHSA-mrhx-c7xc-m3w5) · [Vitest UI advisory](https://github.com/advisories/GHSA-5xrq-8626-4rwp) · [Vitest path advisory](https://github.com/advisories/GHSA-82fw-gwwq-j7x9) · [Vitest mock advisory](https://github.com/advisories/GHSA-qxg6-89mg-rqv8)
- Existing contract tests cover simultaneous guest reservation, exact retry after lost responses, wrong-scope credentials, owner revocation, readiness conflicts and rate windows. HTTP regressions exercise origin and preflight denial, malformed and oversized input, scoped guest credentials, invitation expiry/replay, compatibility-before-admission and signal generation bounds. The local SDK tests validate server/browser module boundaries and Vercel wrapper behavior with a stubbed provider.
- Firefox connected and exchanged traffic while Core initially returned an undefined ICE path. The browser reported a selected `candidate-pair` without a `transport.selectedCandidatePairId`. Core now prefers the transport ID and falls back to the explicitly selected pair. The tests accept either host or peer-reflexive candidates on the local path and log only candidate types.
- The architecture still uses authenticated HTTP mailboxes and the existing shared WebRTC control frames. This stage adds test and deployment tooling without changing room admission or message formats.

## Verification matrix

| Check | Status and evidence |
| --- | --- |
| Lint, builds, TypeScript, default tests | Passed on Windows with Node 24.13.0 and pnpm 10.28.2. 35 tests passed. The seven Redis-specific cases require a configured endpoint. |
| Existing Chrome suites and external SDK regression | Passed Core, Rooms, Federation and all three packed SDK consumer apps in Chrome 158.0.8127.38. |
| Firefox, Edge and mixed-browser compatibility | Core, Rooms and Federation passed in Firefox 146.0.1 and Edge 158.0.4370.45. The Core suite passed with Chrome and Firefox as peers. CI now reruns the Firefox regression suites on Linux. |
| Safari/WebKit | Windows Playwright WebKit 26.0 exposes no native `RTCPeerConnection` even in a secure loopback context. Safari on Apple hardware remains pending. |
| Redis contract against an actual local server | All 14 backend contract tests passed, including the seven previously skipped Redis cases. Used official Redis 7.4.12 in WSL over loopback TCP. The Redis-backed Rooms browser regression passed separately. |
| External STUN | Passed Chrome gathering with `stun:stun.l.google.com:19302`. Each isolated browser gathered `srflx` as offerer in two runs with roles swapped. Both sample messages arrived. The selected local path was `host / host` in both runs. |
| Deployment packaging | Generated self-contained Rooms, Federation A and Federation B Vercel folders locally with matching exact-origin browser configuration. They use the packed SDK, existing demo assets and real route handlers. The hosted fixtures include a random per-instance evidence header and application-side duration. |
| Live Vercel and hosted Redis | Setup reported by the operator. The Rooms Upstash database was created with Mumbai, India as its primary region. The operator reported redeploying Rooms to the [production domain](https://backyard-connect-rooms-demo.vercel.app) after configuring its exact origin. The first manual sign-in attempt after replacing the owner verifier displayed the generic error “Unable to complete the request.” The operator confirmed HTTP 503 with the response code configuration-unavailable. This identifies a handler initialization failure. After rechecking the Redis environment variables, the operator reported that the demo still showed the generic failure. Direct navigation to the API returned forbidden-origin and the browser reported a blocked eval CSP issue in client.js. A subsequent sign-in POST returned 403 on the deployment-specific hostname backyard-connect-rooms-demo-dk6t3gbtp-vedantbarhate.vercel.app. That hostname differs from the configured stable production origin. The operator then reported successful owner sign-in on two devices. The exact configuration change leading to success was not confirmed. The operator then reported that two devices connected and exchanged messages after the guest-join step. The operator subsequently confirmed binary sample delivery and a working ping. After reloading the guest page, the operator reported that Mark ready reappeared and messaging worked again. The network pair remains unverified. The first hosted Redis contract attempt stopped during local configuration with Invalid Redis REST URL, before any request to Upstash. Seven memory cases passed and the seven Redis cases did not run. After correcting the URL, the operator reported 13 of 14 cases passed. The remaining failure was at the compare-exchange write with a 750 ms absolute expiry. That window can be too short for a hosted REST request. The hosted fixture now allows five seconds for the temporary record while still verifying the successful write, physical expiration, and rejection of a stale replacement. On 2026-12-04, the operator reported that all 14 backend cases passed on rerun, including all seven against the Mumbai Upstash REST endpoint. Cross-worker verification remains pending. |
| Hosted single-deployment Rooms | Passed. The operator reported two devices connected and exchanged text and binary payloads, and confirmed that ping worked. Guest reload restored messaging and reset readiness. The operator reported that a third browser could not join while the guest seat was occupied. The precise response was not reported. The operator reported the used-invitation retry check after the guest left as complete, with rejection expected and the exact response not supplied. For the unused invitation expiry check, the operator followed the six-minute wait and reported the expected “That invitation is invalid or has expired” message. The manual Rooms flow is verified. On 2026-12-04, the operator ran the automated hosted Rooms regression in Chromium 158.0.8127.38. Owner login, guest admission, third-seat rejection, text, binary, readiness, ping, reload/reconnect, leave, and guest replacement all passed. The reported ICE pair was host / prflx. The local test runner was Node 20.19.3 and emitted an engine warning. The repository targets Node 24. The Mumbai Upstash REST contract passed separately. Separate-network and cross-worker verification remain open. |
| Hosted two-deployment Federation | In progress. On 2026-12-04, the operator reported successful text, sample-byte delivery, and ping across two different Vercel deployments and affirmed the separate Upstash setup. The operator confirmed that messages could still be exchanged after the guest reload. The readiness reset was not explicitly reported. The operator also confirmed that the roles could be reversed and the new room supported messaging. A third browser received the expected room-already-has-a-guest response. After the guest left, the operator reported that reusing the code returned “That invitation is invalid or has expired.” The code age was not provided, so this run confirms rejection and does not isolate replay from expiration. In the separate unused invitation expiry check, the operator reported the expected “That invitation is invalid or has expired” response after following the six-minute wait. |
| Hosted cross-worker behavior | Pending confirmation using worker or cold-start evidence. |
| Federation on separate networks | First attempt failed. The operator reported that the host showed Guest joined and Connection failed after moving one device to a different network. Admission succeeded. The precise signaling or connectivity failure is still unconfirmed. The deployed demo used no ICE servers. Federation now accepts an optional public STUN list at build time. A local asset check verified separate Rooms and Federation STUN settings and rejection of TURN URLs. The Node 24 workspace checks and both browser regressions passed locally. Both hosted demos now use the Google public STUN server by default. Local checks confirmed the default in both deployment builds, distinct per-demo overrides, and unchanged loopback browser flows. The operator reported the same guest-admitted but connection-failed outcome in both demos on the cross-network retry. The operator reported “WebRTC connection failed” under Activity. That message is emitted when the browser reports its native peer connection in the failed state. It does not identify the underlying network cause. Candidate evidence and forced relay verification remain pending. |
| Rooms on separate networks | The operator reported that the cross-network connection failed on the first attempt and again on the retry. Candidate evidence and relay testing remain pending. |
| External forced TURN | Pending. Requires disposable TURN credentials. |

## Measured control channel behavior

Chrome 158.0.8127.38 on Windows, same machine, actual Core sender and receiver. The test-only comparison used a negotiated reliable channel on the same SCTP association. Each row has 30 attempts per control path, alternating which path runs first. A burst sends 16 KiB payloads immediately before the control frame. The throughput column is delivered payload divided by observed burst window, including the control measurement and drain interval.

| Load | Shared ping p50 / p95 | Dedicated ping p50 / p95 | Payload throughput |
| --- | --- | --- | --- |
| Idle | 1.0 / 1.4 ms | 0.9 / 1.4 ms | No bulk payload |
| 8 sends per trial | 128.7 / 145.8 ms | 120.0 / 144.1 ms | 0.97 MiB/s |
| 32 sends per trial | 248.0 / 272.3 ms | 234.8 / 250.1 ms | 0.96 MiB/s |

Under saturation, 900 payloads were delivered and 1,020 bulk submissions hit backpressure across 60 trials. No shared ping was rejected in this run. Both control paths slowed materially under load. The separate channel showed a small improvement under saturation in this local run. The measured result leaves the current wire protocol in place. WAN, loss and relay effects remain unmeasured. Reproduce with `node tests/stage-07-control.mjs` after building and selecting a Playwright browser.

## Mailbox measurements

The benchmark measures one Rooms connection at a time, with separately timed setup and ten seconds of connected-idle polling. HTTP byte counts are JSON bodies. Redis byte estimates are JSON-encoded command arguments and results. They exclude headers, encryption, RESP overhead and provider billing behavior. The script supports TCP or Upstash REST. Reproduce with `node tests/stage-07-mailbox.mjs` and a disposable Redis endpoint.

Three Chrome runs used the local Redis 7.4.12 server. Setup timing begins just before the Playwright Join action and ends when both app screens report connected. It includes browser automation overhead and excludes owner login and room creation.

| Phase | Duration | HTTP calls | HTTP body bytes combined | Redis commands (mailbox only) | Redis JSON bytes combined (mailbox only) |
| --- | --- | --- | --- | --- | --- |
| Setup | 1.262 to 2.127 s, median 1.300 s | 13 to 16 | 7,522 to 9,104 | 69 to 81 (36 to 39) | 64,087 to 70,127 (42,824 to 43,186) |
| Connected idle during the active signaling window | 10.003 to 10.010 s | 10 sync calls | 3,730 to 3,827 | 45 (10) | 38,621 to 38,626 (17,165 to 17,170) |

Connected peers still synchronize readiness and room state. Until the signaling window expires, the mailbox reads also return the stored record before cursor filtering. This explains why idle traffic still spends mailbox commands and bytes in the measured window. It identifies a candidate for reducing repeated mailbox reads. The hosted REST cost and setup latency will determine whether changing polling or storage is justified. Hosted function and REST measurements remain pending.

## Rooms self-hosting setup

The original hosted run exposed friction in copying storage credentials, generating two owner-related variables, and configuring the origin. For a fresh Rooms project, the simplified Vercel adapter uses the platform's production domain and a project-specific namespace. The Upstash integration supplies the Redis endpoint and token. The deployer supplies `BACKYARD_OWNER_PASSPHRASE` as a Production secret with the existing 12-character minimum. The ready-to-use [Rooms guide](../../examples/rooms-demo/README.md#deploy-one-vercel-project-with-upstash) describes the flow.

The adapter uses server-side key derivation with the Redis credential and deployment scope to give workers the same verifier salt and guest signing key. Existing deployments can retain their explicit credential pair. Changing the Redis token in simplified mode invalidates active credentials. The Node 24 workspace check and all three packed SDK consumer apps passed. The external Rooms consumer also verified sign-in and exact guest retry across independently initialized handlers with stubbed Redis, passphrase and token rotation, production origin validation, and failure on incomplete configuration. The pre-existing hosted Rooms and Redis results cover the explicit configuration. On 2026-12-04, the operator reported that connecting the Mumbai Upstash resource through Vercel Marketplace automatically added KV_REST_API_URL and KV_REST_API_TOKEN to the new Rooms project. After redeploying, the operator confirmed sign-in worked on the simplified deployment using the production domain and the single manually entered owner passphrase. This verifies deployment setup and sign-in. The full two-device Rooms regression was run on the earlier deployment.

## Federation self-hosting setup

Federation reuses the Rooms Vercel configuration for the stable Production domain, default Redis namespace, injected Marketplace credentials and owner passphrase. Each deployment still supplies the other deployment's exact trusted origin and uses the same application ID and version. The two instances require separate Redis databases. Existing projects can keep their explicit settings.

The Node 24 workspace check and three external SDK consumer tests passed. The new Federation SDK fixture verifies sign-in on two independently configured instances with separate Redis stubs, stable credentials across workers, an allowlisted preflight, rejection of an incompatible join without consuming the invitation, and retry on the creator's separate worker. This is local evidence. Live Federation across two Vercel deployments is still pending.

The hosted Federation demo generator now uses the same app ID and version as the local demo and configures each project to trust the other from the two input domains. This removes three manual environment entries from the paired demo. Both generated folders were installed outside the repository. Their packaged handlers initialized with just the passphrase and supplied Vercel/Marketplace settings, and accepted their generated peer preflight. No provider requests were made by this smoke check. SDK deployments still declare application compatibility and can optionally restrict admission to configured origins.

### Invitation-only Federation

The browser now takes the creator's exact HTTPS address from the Smart Room Code. The creator admits a compatible guest with a valid, unused invitation, then binds the guest credential to that room and the origin that joined. The browser omits cookies and refuses redirects on peer requests. The guest route requires the invite or bearer credential in addition to its CORS checks. Each deployment still protects its owner API with its own exact origin and local authentication. An explicit peer allowlist remains available for restricted deployments.

The local and generated demos use the bundled demo identity and invite discovery. Hosted demo preparation takes no peer URLs. The Node 24 workspace check passed 36 tests, with seven opt-in Redis cases skipped in that local run. The HTTP regressions cover unconfigured HTTPS peers, invalid and incompatible invites, expiry and replay boundaries, and attempts to use the bearer from another origin. The Federation and Rooms browser suites and all three external SDK consumer suites passed locally. Both hosted Federation folders were generated without peer URL arguments, installed outside the repository, and confirmed locally to initialize and accept a valid HTTPS preflight from an unconfigured origin. The operator reported a successful hosted payload and ping check between two independent Vercel deployments. The remaining hosted cases are pending.

### Federation GitHub import

Both Vercel projects can now import the same example source from their respective GitHub repositories, using examples/federation-demo as the root. The example has a workspace package, a checked-in Vercel build, and local and peer API routes. It keeps the demo app identity in code and can discover peers by invitation. The standalone CLI artifact is still available for worker and timing evidence.

Frozen workspace installation, the Federation asset build, the two-instance browser flow, and a smoke test of both API routes and Production CSP headers passed locally on Node 24. The operator confirmed text, binary, and ping success across two different Vercel deployments during the Git-import workflow.

### HTTPS fallback for cross-network connections

The Rooms and Federation demos now try WebRTC first and coordinate an automatic HTTPS fallback when WebRTC reports a fatal transport error. The browser uses the same room endpoint, seat credentials and readiness flow. Federation's guest contacts the creator directly with its origin-bound bearer. The creator queues data in its existing store, so the demos use the same Vercel projects, passphrases and Upstash links. No additional account or credential is required. Separate SDK consumers opt in on the client and server. An explicit TURN-only ICE policy stays on WebRTC.

The fallback supports ordered text, JSON and binary frames and peer ping. Frames are scoped to the room generation. Atomic sequence tracking handles a lost HTTP response without delivering duplicates, and acknowledgement removes data from the receive queue. The cap is 16 KiB per payload, four frames per exchange, and eight queued frames per direction. Relay requests use the existing per-seat sync rate limit. Undelivered frames age out after 30 seconds and are cleared when polling observes the expiry. When both browsers disappear, stored data can remain until the room expires. HTTPS encrypts the link to the creator, whose server and datastore can read relay payloads. Reconnect or reload starts a new generation and tries WebRTC again.

Node 24 lint, build, typechecks and unit tests passed with 37 tests passing and seven opt-in Redis contract cases skipped in this run. The shared HTTP regression covered missing credentials, wrong guest origin, opt-in behavior, oversized and over-batch inputs, invalid cursors and sequence gaps, duplicate writes, queue limits, generation isolation, expired frames and credential revocation. Existing Chrome Core, Rooms and Federation regressions passed, including the Rooms signaling expiry recovery and direct host/host ICE paths.

All three packed SDK consumers passed in separate projects. The packed Rooms Vercel adapter fixture also transferred a relay frame across two independently initialized handlers against the same stub Redis endpoint. Both production demo asset builds and all three local Vercel fixture builds completed.

The forced browser test injected a native failure on one side only. Both browsers then completed the relay handshake against loopback memory stores. Federation used separate origins and separate stores. In both demos, text arrived in order and exactly once after one committed HTTP response was dropped. Binary, ping, readiness, reload and leave passed.

| Browser | Demo | Setup | Three application ping samples |
| --- | --- | --- | --- |
| Chromium 158.0.8127.38 | Rooms | 4.534 s | 1.909, 1.676, 2.294 s |
| Chromium 158.0.8127.38 | Federation | 3.326 s | 1.650, 1.842, 2.165 s |
| Firefox 146.0.1 | Rooms | 3.124 s | 1.648, 1.729, 2.229 s |
| Firefox 146.0.1 | Federation | 3.437 s | 2.095, 2.458, 2.530 s |

Setup was measured from the join click to both browsers showing Connected and HTTPS relay. The timings include polling and local browser automation. They characterize the fallback on loopback and leave hosted latency, throughput and quota usage open. The relay polls roughly once per second per idle seat and up to twice per second while exchanging messages. When enabled, the direct workflow adds a Redis read to check for relay activation. The measured round trips are too high for timing-sensitive gameplay.

Live Vercel and Upstash fallback on the previously failing network pair remains pending. Retest Rooms first and then both updated Federation demos using the [HTTPS fallback checklist](../feasibility/stage-07-live.md#4-verify-the-https-application-fallback). This application transport is independent of the external forced TURN probe, which remains unverified.

## Manual actions and release readiness

The [live verification checklist](../feasibility/stage-07-live.md) covers account setup, test app preparation, hosted Rooms and Federation, cross-worker evidence, device/network checks, and external ICE. It also describes which results and timings to retain.

Stage 7 remains open. Hosted outcomes, production-like relay and separate-network behavior, and hosted load measurements still gate readiness. Transport success on loopback and successful external STUN gathering provide separate pieces of evidence for that gate.
