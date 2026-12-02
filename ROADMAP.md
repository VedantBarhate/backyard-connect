# Roadmap

| Stage | Scope | Exit evidence |
| --- | --- | --- |
| 1. Foundation and feasibility | Workspace, protocol and package contracts, threat model, CI, provider probes | Reproducible workspace, passing smoke checks, and deployment evidence or recorded blockers |
| 2. Core networking | Native WebRTC transport, manual and supplied signaling, message delivery, lifecycle and ICE configuration | Two browser contexts exchange text and binary data and clean up on disconnect |
| 3. Core backend primitives | Owner authentication, sessions, invitation and room lifecycle, rate limits, memory and Redis adapters | Contract tests for concurrency, replay, expiry, and deployed storage |
| 4. Rooms | One deployment with owner and guest admission, automatic signaling and readiness | Two browsers connect on one deployment and invalid joins are rejected |
| 5. Federation | Smart Room Codes, remote admission, compatibility, signaling and recovery | Two independently configured deployments connect from their respective sites |
| 6. Public SDK | Stable module exports, package boundaries, examples and deployment adapters | Clean consumers can import each module independently |
| 7. Hardening | Cross-browser/network testing, relay and retry behavior, security and usage analysis | Measured results and documented release limitations |
| 8. Release | npm distribution, docs, examples and deployment templates | Verified release artifacts and authorized publication |

[Project handoff](BACKYARD_CONTEXT.md)
