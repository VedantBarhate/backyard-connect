# Project progress

Updated 2026-12-05.

| Area | Status |
| --- | --- |
| Stage 1 foundation | Approved. See the [Stage 1 report](docs/stages/stage-01-report.md). |
| Stage 2 Core networking | Approved. The [standalone Core demo](examples/basic-p2p/README.md) and browser tests pass. |
| Stage 3 Core backend | Approved. Backend procedures are in the [Node guide](docs/backend.md). |
| Stage 4 Rooms | Approved. Rooms and signaling-expiry recovery pass locally. See the [Stage 4 report](docs/stages/stage-04-report.md). |
| Stage 5 Federation | Implemented and verified in two browser contexts on two local application origins with separate stores. See the [Stage 5 report](docs/stages/stage-05-report.md). |
| Hosted and network verification | Hosted Vercel and Upstash, separate-network Rooms and Federation, and forced TURN over UDP and TLS verified. Hosted cross-worker and performance checks were skipped by maintainer decision. |
| Stage 6 SDK and developer experience | Approved. See the [SDK guide](docs/sdk.md) and the [Stage 6 report](docs/stages/stage-06-report.md). |
| Stage 7 security and reliability | Complete. See the [verification report](docs/stages/stage-07-report.md) for evidence and limitations. |
| Stage 8 release | In progress. GitHub-facing documentation covers SDK integration, application self-hosting, contributions, and security reporting. The docs link check and the packed SDK tests in separate Core, Rooms, and Federation apps passed. The [v0.1.0-alpha.0 GitHub prerelease](https://github.com/VedantBarhate/backyard-connect/releases/tag/v0.1.0-alpha.0) is published. Its SDK archive matched the locally tested archive and installed from the public release URL in a clean app. Core, Rooms, and Federation imports passed. |

See the [Federation demo](docs/federation.md) and the [feasibility runbook](docs/feasibility/README.md).
