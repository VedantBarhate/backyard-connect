# Roadmap

| Stage | Scope | Exit evidence |
| --- | --- | --- |
| 1. Foundation and feasibility | Workspace, protocol and package contracts, threat model, CI, provider probes | Reproducible workspace, passing smoke checks, and deployment evidence or recorded blockers |
| 2. Core networking | Native WebRTC transport, manual and supplied signaling, message delivery, lifecycle and ICE configuration | Two browser contexts exchange text and binary data and clean up on disconnect |
| 3. Core backend primitives | Owner authentication, sessions, invitation and room lifecycle, rate limits, memory and Redis adapters | Contract tests for concurrency, replay, expiry, and deployed storage |
| 4. Rooms | One deployment with owner and guest admission, automatic signaling and readiness | Two browsers connect on one local instance and invalid joins are rejected. Hosted verification is scheduled for Stage 7. |
| 5. Federation | Smart Room Codes, remote admission, compatibility, signaling and recovery | Two independently configured local instances connect from their respective sites. Hosted verification is scheduled for Stage 7. |
| 6. Public SDK | Stable module exports, package boundaries, examples and deployment adapters | Clean consumers can import each module independently |
| 7. Hardening | Cross-browser/network testing, relay and retry behavior, security and usage analysis | Measured results and documented release limitations |
| 8. Release | npm distribution, docs, examples and deployment templates | Verified release artifacts and authorized publication |

## Stage 5 carry-forward

- Extract common send, poll, cursor, and cancellation behavior from the existing Rooms mailbox when Federation becomes its second consumer. Keep Rooms authentication and Federation cross-origin admission at their own boundaries.
- Validate protocol and application compatibility before the room owner consumes the guest invitation. Cover mismatches and negotiated fields that are required but missing.
- Use [the alternative Federation architecture](https://github.com/VedantBarhate/bkyrd-conn/blob/58d6fdc08c895f81508fc56fbdc2951266c91bf0/ARCHITECTURE.md) and [Smart Room Code implementation](https://github.com/VedantBarhate/bkyrd-conn/blob/58d6fdc08c895f81508fc56fbdc2951266c91bf0/packages/protocol/src/smart-code.ts) as references. The versioned code carries an instance origin, room ID and scoped invitation. Preserve our Core, room generations, authentication, and Redis adapter.

## Stage 7 carry-forward

- Verify Vercel, hosted Upstash, external STUN and TURN, and separate-network paths. See the [Stage 7 report](docs/stages/stage-07-report.md) for results and limitations.
- Measure control-frame delay under application traffic before evaluating a dedicated control channel. Measure mailbox request count, Redis command and byte volume, and setup latency before optimizing storage or polling.

[Project handoff](BACKYARD_CONTEXT.md)
