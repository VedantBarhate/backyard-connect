# Stage 5 implementation report

**Date** 2026-12-03

**Status** Federation is implemented. The local two-instance exit check passed with separate stores. Hosted verification is scheduled for Stage 7.

## Implementation completed

- Added browser and Node Federation entry points. Both users authenticate locally with their own deployment's owner session. The joining browser stays on its own site and contacts the room creator directly for admission and signaling.
- Added strict versioned Smart Room Codes with an origin, creator room ID, scoped invitation, and required protocol and application metadata. Codes are bounded, use canonical base64url, and are validated before endpoint selection.
- Kept one authoritative room on the creator. Compatibility is checked against both the deployment and the stored room before the atomic invitation reservation. A mismatch leaves the invite usable.
- Bound remote admission, exact retry and guest access to the configured browser origin. The remote endpoint uses an exact origin allowlist and preflight policy. Browser requests omit cookies, reject redirects and bound and validate signaling replies. The originating user sends their passphrase only to their own instance.
- Reused the existing expiration, leave, readiness, reconnect, cursor pagination, and Core WebRTC behavior through the private signaling workspace. Rooms and Federation retain separate HTTP authorization policies. The Core browser transport and memory and Redis adapters retain their existing entry points.
- Added a local demo with two independent HTTP origins, passphrase verifiers, guest credential keys, and memory stores.

## Files created or modified

| Area | Files |
| --- | --- |
| Federation | New `packages/federation` package with browser client, Node handler, and Smart Room Code codec. |
| Shared signaling | New private `packages/signaling` package. Moved the existing mailbox and shared HTTP session behavior out of Rooms. Added bounded JSON parsing and validated synchronization replies. |
| Core, Protocol, Rooms | Updated Core's Node room and reservation contracts, added the compatibility schema to Protocol, and migrated Rooms to the shared transport and HTTP helpers. |
| Demo | Added `examples/federation-demo/client.mjs` and `serve.mjs`. Factored common browser UI and local HTTP shell out of the Rooms demo. |
| Tests and workspace | Added `tests/federation.test.ts` and `tests/federation-browser.mjs`. Updated browser export checks, root scripts, lockfile, and Linux browser CI. |
| Documentation | Added `docs/federation.md` and this report. Updated `README.md`, `ARCHITECTURE.md`, `PROGRESS.md`, and the infrastructure runbook. |

## Adopted approaches and decisions

| Decision | Reasoning |
| --- | --- |
| Browser-to-creator signaling | Adopted the alternative's cross-instance shape. The joining deployment supplies its own authentication and version metadata. Its server performs no outbound request to the creator and stores no remote room. [Alternative Federation architecture](https://github.com/VedantBarhate/bkyrd-conn/blob/58d6fdc08c895f81508fc56fbdc2951266c91bf0/ARCHITECTURE.md) |
| Versioned, origin-bearing codes | Adopted the alternative's `BYC1.` and base64url JSON shape. The strict payload and credential format in this repository are its own wire contract. HTTPS origins must be exact DNS origins and explicitly trusted. HTTP loopback requires an explicit development option. [Alternative Smart Room Code](https://github.com/VedantBarhate/bkyrd-conn/blob/58d6fdc08c895f81508fc56fbdc2951266c91bf0/packages/protocol/src/smart-code.ts) |
| Compatibility at the atomic transition | Protocol version, app ID and exact app version are mandatory. Compatibility is checked before the state mutation, including when the deployment version changed after the room was created. The joining application's declaration is a compatibility input. Credentials and scope provide authorization. |
| Reuse existing signaling | Rooms and Federation share one mailbox and peer-session implementation, including limits, deduplication, expiry, abort handling and fresh generations. HTTP credentials and origin policy remain at the module boundary. |
| Origin-scoped guest access | Federation's remote API accepts bearer credentials from the admitted browser origin. Preflight and actual requests check the allowlist, and allowed error responses expose `Retry-After` so the existing backoff logic applies. [Fetch CORS standard](https://fetch.spec.whatwg.org/#http-cors-protocol) |

## Local test results

Executed on Windows with Node.js 24.13.0, pnpm 10.28.2, and installed headless Chrome.

| Command | Result |
| --- | --- |
| `pnpm install --frozen-lockfile` | Passed with the updated lockfile and new private workspace entries. |
| `pnpm check` | Passed lint, all workspace builds, Node and browser type checks, and all 35 default tests. Seven optional Redis cases were skipped in this local run. |
| `pnpm test:federation` | Passed in Chromium 158.0.8127.38 with two distinct loopback origins and memory stores. Verified independent login, no remote request before local authorization, direct CORS signaling without cookies, bidirectional text and binary, readiness, reload and recovery, and leave. The selected ICE pair was host / host. |
| `pnpm test:rooms` | Passed the standalone Rooms workflow and the missing-offer, explicit-reconnect and established-mailbox expiry regression. |
| `pnpm test:browser` | Passed standalone Core manual and adapter-driven signaling and transport cleanup. |
| `pnpm --filter @backyard-connect/rooms-demo build:assets` | Passed the existing Rooms deployment asset build locally. |
| `pnpm probe:browser` | Passed the previous local browser CORS and ICE probe. |

The HTTP tests exercise strict code parsing and origin restrictions, preflight denial, isolated local owner authorization, oversized remote replies, missing or incompatible metadata, the stored-room compatibility check, authenticated exact retry, blocked reuse from a different allowed origin, room isolation, expiry and remote leave.

## Remaining limitations and verification

- The local demo uses two HTTP listeners in one process with distinct credentials and in-memory stores. The verification covers cross-origin browser behavior and local peer transport.
- Operators configure which origins trust one another. Compatibility uses exact app versions. Restarting a room replaces the peer and resets readiness. Application state synchronization remains application-owned.
- Live Vercel, hosted Upstash and cross-worker consistency, external STUN, forced TURN, and separate-network connectivity remain pending in the [Stage 7 feasibility runbook](../feasibility/README.md). Dedicated control-channel evaluation and mailbox performance optimization remain deferred to Stage 7.
- See the [Federation guide](../federation.md) for local commands and the two-instance workflow.

Stage 6 awaits explicit approval.
