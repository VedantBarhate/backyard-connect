# Stage 6 implementation report

**Date** 2026-12-03

**Status** SDK implementation and local external-consumer verification complete. Hosted infrastructure and separate-network verification remain pending for Stage 7.

## Implementation completed

- Added a packable ESM SDK with independent Core, Rooms, and Federation browser entry points and explicit Node entry points for their server APIs. Published declarations describe each subpath, including the shared `ConnectedSession`, signaling contracts, mode-specific configuration, and structured errors.
- Kept the existing package implementations as the source of the SDK. The packager stages each compiled module once, rewrites workspace imports to package-relative references in JavaScript and declarations, and emits an explicit file allowlist. Consumers install one archive with `zod` as its sole runtime npm dependency.
- Added Node-only memory, Redis, and mode-specific Vercel adapter exports. Both Vercel adapters use the existing Core backend and Redis REST client. The Rooms demo now uses the same provider adapter as the external template.
- Added independent Vercel route templates, typed minimal browser examples, an installation and deployment guide, and a Linux CI step that installs and exercises the packed SDK outside the workspace.

## Files created or modified

| Area | Files |
| --- | --- |
| SDK and Core | `packages/sdk/build.mjs`, `packages/sdk/README.md`, `packages/core/src/index.ts` |
| Provider adapter and integration | `adapters/vercel/package.json`, `tsconfig.json`, and `src/{shared,rooms,federation}.ts` in that adapter, plus `examples/rooms-demo/api/rooms.mjs` and `examples/rooms-demo/package.json` |
| Deployment templates | `templates/README.md`, `templates/rooms-vercel/`, and `templates/federation-vercel/` with standalone npm manifests, environment examples, Vercel configuration, and Web Fetch wrappers |
| SDK examples | `examples/sdk/README.md`, `core.ts`, `rooms.ts`, `federation.ts`, `session.ts`, and `managed.ts` |
| Tests and tooling | `tests/sdk-consumers.mjs`, `tests/sdk/managed-server.mjs`, `tests/sdk/verify-node.mjs`, `package.json`, `pnpm-lock.yaml`, `.gitignore`, and `.github/workflows/ci.yml` |
| Documentation | `docs/sdk.md`, this report, `README.md`, `ARCHITECTURE.md`, `PROGRESS.md`, and `docs/feasibility/README.md` |

## Technical decisions

| Decision | Reasoning |
| --- | --- |
| One private prerelease tarball with explicit subpaths | Adopted the reference SDK's Core, Rooms, Federation, and server subpath structure. A single Node 24 ESM package preserves module and error-class identity and supports installation without the monorepo. The explicit export map exposes the supported interfaces and allows a browser bundler to resolve just the selected model. [Reference SDK manifest](https://github.com/VedantBarhate/bkyrd-conn/blob/58d6fdc08c895f81508fc56fbdc2951266c91bf0/packages/sdk/package.json) · [Node conditional exports](https://nodejs.org/docs/latest-v24.x/api/packages.html#conditional-exports) |
| Stage the existing TypeScript output | Adopted the reference's browser/server partition through export conditions and declaration checks. The existing compiler is sufficient for the distribution. The tarball includes one copy of each module and has no unresolved private workspace package references. [Reference build configuration](https://github.com/VedantBarhate/bkyrd-conn/blob/58d6fdc08c895f81508fc56fbdc2951266c91bf0/packages/sdk/tsup.config.ts) |
| Keep connected-session behavior in Core and shared signaling | The same session methods, events, payload limits, recovery, and error properties are usable through the SDK. The only Core API addition is a public type export for `SignalMessage`, so applications can type their own signaling transport. |
| Provide small Vercel route wrappers | Adopted the reference's dedicated deployment templates and provider configuration at the edge of the app. The wrappers reuse the existing credential and REST storage APIs and return a sanitized 503 when configuration is unavailable. Hosted authorization and signaling require durable shared storage across workers. [Reference Rooms template](https://github.com/VedantBarhate/bkyrd-conn/blob/58d6fdc08c895f81508fc56fbdc2951266c91bf0/templates/rooms-vercel/api/backyard/%5B...route%5D.ts) · [Reference Federation template](https://github.com/VedantBarhate/bkyrd-conn/blob/58d6fdc08c895f81508fc56fbdc2951266c91bf0/templates/federation-vercel/api/backyard/%5B...route%5D.ts) · [Vercel Node runtime](https://vercel.com/docs/functions/runtimes/node-js) |

## Tests and results

| Check | Result |
| --- | --- |
| Frozen workspace install, lint, build, Node and browser type checks | Passed on Windows with Node 24.13.0 and pnpm 10.28.2. |
| `pnpm check` | 35 tests passed and 7 opt-in Redis contract tests skipped because this run had no Redis endpoint configured. |
| `pnpm test:browser` | Passed standalone manual and adapter-driven WebRTC, message delivery and limits, failure handling, and cleanup in Chrome. |
| `pnpm test:rooms` and `pnpm test:federation` | Passed local browser regression flows, including the shared signaling expiry and recovery behavior. |
| Packed SDK installation and declarations | `npm install` succeeded in three temporary application directories outside the monorepo. The installed package was checked for real paths and its export map. Strict TypeScript checks passed for both NodeNext and browser Bundler resolution. |
| Packed SDK browser boundaries | Core's browser bundle contained Core and its protocol dependency. Rooms loaded shared Core and signaling without Federation. Federation loaded shared Core and signaling without Rooms. Each browser app rejected Node-only exports during bundling. Direct internal and bare-package imports were rejected by Node. |
| Packed SDK browser usage | Real browser peers exchanged text in both directions in each app. Core used app-supplied signaling, Rooms used the installed same-origin handler, and Federation used two independent loopback origins with separate stores and local owner credentials. |
| Packed Vercel route templates | Installed Node handlers returned a sanitized response on missing configuration. With synthetic configured origins and a locally stubbed REST transport, both modes exercised Redis-backed owner-login wiring through the existing client. Federation allowed the configured preflight and rejected an unlisted origin. This exercised adapter wiring using an in-process stub. |

## Infrastructure feasibility and limitations

- The tested artifact is the private Node 24 ESM prerelease `dist/backyard-connect-0.1.0-alpha.0.tgz`. An external project needs access to that file and to the npm registry for the runtime dependency. Registry publication, package-name availability, and release compatibility remain outside this stage.
- The browser results use one local Chrome installation and loopback application servers. The Vercel wrappers were loaded and called locally. Vercel route discovery, worker lifecycle, Redis consistency, provider limits, and production network behavior are still unverified.
- Stage 7 retains live Vercel and hosted Upstash including cross-worker visibility and revocation, hosted CORS and separate deployments, external STUN, forced TURN, and separate-network routing. Dedicated WebRTC control-channel evaluation and mailbox performance work remain deferred. The [feasibility runbook](../feasibility/README.md) tracks these checks.

## Manual actions and readiness

No external setup is required for the completed local verification. To install the SDK in another repository, run `pnpm pack:sdk` and use the archive according to the [SDK guide](../sdk.md). For Stage 7 after approval, make the archive available in each deployment's build context, configure the Vercel projects and exact HTTPS origins, and provision separate Upstash stores and instance credentials for the Federation pair. The [deployment templates](../../templates/README.md) list the environment variables and API routes.

Stage 6 meets the local exit gate. The three modes can be installed and exercised independently without reaching into the monorepo. Stage 7 is ready for approval and has not started.
