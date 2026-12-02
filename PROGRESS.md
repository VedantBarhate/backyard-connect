# Project progress

Updated 2026-12-03.

| Area | Status |
| --- | --- |
| Stage 1 foundation | Approved. See the [Stage 1 report](docs/stages/stage-01-report.md). |
| Stage 2 Core networking | Approved. Standalone transport and the [two-tab demo](examples/basic-p2p/README.md) passed browser verification. |
| Stage 3 Core backend primitives | Implemented. Owner sessions, room and invitation lifecycle, atomic admission, readiness, rate limits, and both adapters are available through the Node-only entry point. |
| Stage 3 local validation | Passed 24 default tests, 14 shared memory and native Redis cases, and the existing browser and loopback CORS regressions. |
| Hosted feasibility | Pending Upstash REST and serverless storage verification, Vercel Hobby signaling and usage measurements, two-deployment cross-origin signaling, external STUN, forced TURN, and separate-network tests. |
| Stage 4 | The backend is ready for Rooms integration. Awaiting explicit approval. |

See the [Stage 3 report](docs/stages/stage-03-report.md), the [backend guide](docs/backend.md), and the [feasibility runbook](docs/feasibility/README.md).
