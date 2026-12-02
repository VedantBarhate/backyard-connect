# Stage 1 implementation report

**Date** 2026-12-03  
**Status** Stage 1 foundation complete, with live infrastructure checks pending as documented below.  
**Readiness** Stage 2 can use the local Core and protocol contracts. Stage 2 requires separate approval.

## Implementation completed

- Created a private TypeScript and pnpm workspace with pinned tool versions, a lockfile, separate Node and browser type checks, linting, and a Windows and Linux CI matrix.
- Implemented strict runtime schemas for versioned SDP and ICE signaling. Added TypeScript contracts for peer configuration, caller-supplied signaling, the shared connected-session interface, and atomic guest admission.
- Established independent browser and Node server imports for Core. Kept Rooms, Federation, production adapters, and public packaging as roadmap items.
- Documented the dependency direction, draft wire format, threat model, development milestones, and current blockers.
- Added a disposable HTTPS mailbox experiment and an independent browser experiment for CORS and ICE. The mailbox can be deployed for a real Upstash check, and the browser probe can accept optional TURN configuration.

## Files created or modified

| Area | Files |
| --- | --- |
| Root workspace and checks | `package.json`, `pnpm-workspace.yaml`, `pnpm-lock.yaml`, `.node-version`, `tsconfig.base.json`, `tsconfig.json`, `tsconfig.browser.json`, `eslint.config.mjs` |
| Continuous integration | `.github/workflows/ci.yml` |
| Protocol | `packages/protocol/package.json`, `packages/protocol/tsconfig.json`, `packages/protocol/src/index.ts` |
| Core | `packages/core/package.json`, `packages/core/tsconfig.json`, `packages/core/src/index.ts`, `packages/core/src/server.ts` |
| Automated checks | `tests/contracts.test.ts`, `tests/browser-exports.ts`, `tests/mailbox.test.mjs` |
| Feasibility experiments | `docs/feasibility/README.md`, `docs/feasibility/browser-probe.mjs`, `docs/feasibility/vercel-probe/api/mailbox.mjs`, `docs/feasibility/vercel-probe/index.html`, `docs/feasibility/vercel-probe/client.mjs` |
| Project documentation | `AGENTS.md`, **updated** `README.md`, `ARCHITECTURE.md`, `ROADMAP.md`, `PROGRESS.md`, `docs/protocol.md`, `docs/threat-model.md`, and this report |

## Technical decisions and reasoning

| Decision | Reasoning |
| --- | --- |
| Pin Node.js 24.13.0 and pnpm 10.28.2 | A single runtime and package-manager baseline makes local setup and CI repeatable. The original shell default was Node 20, so validation used an on-demand Node 24 installation. Vercel supports the 24.x line. [Vercel runtimes](https://vercel.com/docs/functions/runtimes/node-js/node-js-versions) |
| Use TypeScript's compiler for ESM and declarations | Two small packages can use a topologically ordered build with no separate bundler. The Node condition and browser-oriented resolver check establish the export boundary before the public npm distribution decision. |
| Start with Protocol and Core | The dependency boundary is testable with two real packages. Rooms and Federation will share the session interface and retain independent admission and discovery workflows. The Core browser entry currently consists of types, with no provider dependency at runtime. |
| Validate discriminated wire messages and UTF-8 limits | Strict schemas reject unknown fields, invalid IDs, and incompatible versions at the protocol boundary. Byte limits reflect the encoded size of multibyte strings. The limits are provisional until browser and hosted measurements inform them. |
| Make admission atomic and retries explicit | The backend contract binds a retry proof to a single guest reservation. It separates reservation IDs from credentials and keeps admission guarantees independent of the datastore. Implementation belongs to Stage 3. |
| Start the hosted experiment with bounded HTTPS polling | SDP/ICE signaling is short-lived and a small HTTPS fixture can measure it with little provider-specific code. Vercel now provides native WebSockets on Functions, correcting the earlier plan's statement that they were unsupported. Compare WebSocket setup and reconnection behavior against measured polling usage before choosing a production transport. [Vercel WebSocket availability](https://vercel.com/changelog/websocket-support-is-now-generally-available) |

## Tests and results

Executed on Windows in `D:\backyard-connect` with Node.js 24.13.0 and pnpm 10.28.2. The shell used `npx.cmd --yes --package=node@24.13.0 --package=pnpm@10.28.2 -c '<command>'` to select these versions without changing the machine-wide installation.

| Command | Result |
| --- | --- |
| `pnpm install` | Passed. Generated the workspace lockfile. |
| `pnpm install --frozen-lockfile` | Passed. The lockfile matched the manifests. pnpm skipped esbuild's optional installation script under its default policy. The build and tests passed with the distributed platform binary. |
| `pnpm check` | Passed. ESLint, both package builds, the Node and browser type checks, and Vitest completed. |
| `pnpm test` (through `pnpm check`) | **8 passed across 2 files.** Five contract tests covered message variants, strict parsing, UTF-8 boundaries, candidate bounds, and use of public types. Three HTTP fixture tests covered preflight, denied origins and credentials, concurrent publish, and read behavior after the fake store record was removed. |
| `pnpm probe:browser` with `BACKYARD_BROWSER_CHANNEL=chrome` | Passed in headless Chrome. The configured loopback origin published and read the sample, an unconfigured origin was blocked by the browser, and an invalid credential received HTTP 401. Two isolated browser contexts exchanged one text message using a **host / host** candidate pair. |

CI is configured for Windows and Linux. Hosted GitHub Actions execution remains pending the user's push.

## Infrastructure feasibility findings

| Area | Evidence and open check |
| --- | --- |
| Vercel Hobby | Provider documentation supports built-in Node functions and native WebSockets. Hobby targets personal, non-commercial use. The HTTPS mailbox is ready for a deployment test. Deployment behavior, usage, and latency remain unmeasured. [Hobby plan](https://vercel.com/docs/plans/hobby) · [Node Functions](https://vercel.com/docs/functions/runtimes/node-js) |
| Redis provisioning and atomic storage | Vercel offers an Upstash Marketplace integration. The hosted fixture calls Upstash's REST API and requests `SET NX EX` for a single expiring record. Local tests used a memory fixture. Credential injection, live concurrent writes, and provider expiry remain to be verified. [Marketplace integration](https://vercel.com/marketplace/upstash) · [Upstash REST API](https://upstash.com/docs/redis/features/restapi) |
| Cross-origin signaling | Real Chrome verified one allowed and one denied loopback origin, plus credential rejection. Separate Vercel HTTPS deployments, their headers, and deployment protection behavior remain to be tested. The probe uses a single configured origin. The policy for arbitrary independent deployments remains open. [Fetch standard](https://fetch.spec.whatwg.org/#http-cors-protocol) |
| ICE and TURN | Host-candidate WebRTC worked on one machine. The probe accepts configurable ICE servers and can assert a selected relay pair. External STUN, forced TURN, and separate-network connection behavior remain unverified. [WebRTC standard](https://www.w3.org/TR/webrtc/) |

## Known limitations and unresolved issues

- Live Vercel, Upstash, and TURN checks require test resources and authorized access. Local success establishes loopback behavior only.
- The hosted fixture uses a synthetic message and a reusable test token. It can demonstrate atomic creation and record expiry, but scope, replay protection, and recovery for production invitations require the full admission contract.
- Application compatibility negotiation, browser session framing, recovery, and size/backpressure behavior still need implementation evidence. The initial contracts may evolve based on browser results.
- Public npm package layout and name availability remain open for the packaging stage. This workspace is private.

## Manual actions

1. Review the changes and perform any Git commit or push yourself. Inspect the first GitHub Actions run after pushing.
2. When ready to close the hosted checks, deploy the fixtures to two disposable Vercel Hobby projects, attach Upstash Redis to the mailbox project, and run the [feasibility instructions](../feasibility/README.md#vercel-hobby-and-upstash). Record timings, HTTP outcomes, and command usage without including credentials.
3. Run the [forced-relay check](../feasibility/README.md#local-browser-and-ice) with short-lived TURN credentials when a relay is available.

## Readiness for Stage 2

The Stage 1 exit criteria are met with explicitly documented live-check blockers. The workspace builds, smoke checks pass, and the session and signaling contracts are ready for standalone peer transport work. Stage 2 remains pending explicit approval. Hosted mailbox and Redis measurements remain open for the later deployment-dependent stages.
