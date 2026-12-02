# Project progress

Updated 2026-12-03.

| Area | Status |
| --- | --- |
| Stage 1 foundation | Approved and committed. See the [Stage 1 report](docs/stages/stage-01-report.md). |
| Stage 2 Core networking | Complete. Standalone WebRTC transport, manual and custom signaling, and the local two-tab demo are implemented. |
| Local validation | Passed 13 smoke tests and the real Chrome Core integration and Stage 1 loopback probes. |
| Hosted feasibility | Pending Vercel Hobby and Upstash verification, two-deployment cross-origin signaling, external STUN, forced TURN, separate-network tests, and hosted signaling usage measurements. |
| Stage 3 | Ready to build against the existing server admission contract. Awaiting explicit approval. |

See the [Stage 2 report](docs/stages/stage-02-report.md) for transport evidence, the [demo guide](examples/basic-p2p/README.md) for local use, and the [feasibility instructions](docs/feasibility/README.md) for the pending infrastructure checks.
