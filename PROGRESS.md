# Project progress

Updated 2026-12-03.

| Area | Status |
| --- | --- |
| Stage 1 foundation | Approved. See the [Stage 1 report](docs/stages/stage-01-report.md). |
| Stage 2 Core networking | Approved. The standalone [Core demo](examples/basic-p2p/README.md) and browser tests continue to pass. |
| Stage 3 Core backend | Approved. Backend procedures are in the [Node guide](docs/backend.md). |
| Stage 4 Rooms | Implemented. Local single-instance owner and guest workflow passed in real browsers. The browser suite passed with both in-memory storage and native Redis. Rooms now surfaces expired setup windows and supports explicit reconnect. |
| Hosted feasibility | Deferred to Stage 7. Pending a live two-browser Vercel and Upstash Rooms session, hosted storage consistency and usage measurements, the two-deployment cross-origin probe, external STUN, forced TURN, and separate-network checks. |
| Stage 5 | Awaiting explicit approval. Mailbox reuse, admission compatibility, and Smart Room Code references are recorded in the [roadmap](ROADMAP.md#stage-5-carry-forward). |

See the [Stage 4 report](docs/stages/stage-04-report.md), the [Rooms deployment instructions](examples/rooms-demo/README.md#deploy-one-vercel-project-with-upstash), and the [feasibility runbook](docs/feasibility/README.md).
