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
| Hosted two-deployment Federation and cross-worker behavior | Pending. Requires stable HTTPS origins, server secrets and independent stores. |
| Separate devices and networks, external forced TURN | Pending. Requires a second device on another network and disposable TURN credentials. |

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

## Manual actions and release readiness

The [live verification checklist](../feasibility/stage-07-live.md) covers account setup, test app preparation, hosted Rooms and Federation, cross-worker evidence, device/network checks, and external ICE. It also describes which results and timings to retain.

Stage 7 remains open. Hosted outcomes, production-like relay and separate-network behavior, and hosted load measurements still gate readiness. Transport success on loopback and successful external STUN gathering provide separate pieces of evidence for that gate.
