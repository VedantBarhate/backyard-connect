# Architecture

Backyard Connect targets two online browsers exchanging text, JSON, or binary data through WebRTC. The application developer chooses a connection workflow. Applications own their data formats, readiness policy, and user interface.

| Layer | Responsibility | Current state |
| --- | --- | --- |
| Protocol | Versioned signaling messages and runtime schemas | Workspace package with SDP and ICE schemas |
| Core | Shared browser session and signaling contracts, plus separate backend ports | Standalone browser WebRTC transport and a separate Node backend service |
| Rooms | Owner invites a guest to a private room hosted by one deployment | Single-instance Rooms browser client and Node handler |
| Federation | Smart Room Code discovery and cross-instance admission through the room creator | Cross-instance Federation browser client and Node handler |
| Public SDK | Independent Core, Rooms, and Federation entry points with a common connected-session contract | Private prerelease tarball with browser and Node export conditions |
| Adapters | Storage and host integrations that implement shared contracts | Memory and Redis adapters, plus the isolated Vercel feasibility probe |

The dependency direction is Protocol → Core → shared signaling → Rooms/Federation → SDK, from dependency to consumer. The memory and Redis adapters consume the Node server storage contract. The Core server service depends on that contract. Core's browser entry uses the shared protocol validator, with no Node.js, UI framework, hosting, or storage dependency. Its `/server` entry is exposed under the Node export condition. The workspace package names are private. The SDK stages their compiled JavaScript and declarations into one tarball with explicit subpath exports. Node server and adapter entries have Node export conditions. Browser entry points resolve only their own transitive modules. See the [SDK guide](docs/sdk.md).

Rooms participants open the same deployment. Rooms and Federation share the bounded signaling mailbox and peer-session lifecycle. Their owner and guest HTTP boundaries are separate. Federation participants stay on their respective deployments. The joining browser contacts the creator's HTTPS signaling API. The creator owns the room record and guest reservation. Federation admits the guest only after compatibility validation and scopes the remote bearer to the admitted origin. Browser peers exchange application data directly when ICE finds a path, or through a configured TURN relay. Rooms and Federation can also opt into an HTTPS application-data fallback through the creator's existing API and store. The hosted demos enable it. The fallback uses the same seat credentials and generation checks as signaling, with its own bounded data queue.

## Core interfaces

- `ConnectedSession` reports state, message and error events, and available delivery modes. Reliable ordered delivery is the default. An optional unreliable mode must be discoverable. A successful send means local acceptance, and payload size or backpressure can cause a typed rejection. Handlers return unsubscribe functions. Closing the session releases resources and stops further sends.
- `SignalingTransport` sends or subscribes to versioned signaling envelopes. Manual exchange and caller-provided signaling remain available to standalone Core. The caller supplies signaling delivery and authentication as appropriate.
- `RoomAdmissionStore` checks the invite digest and expiry, consumes the invitation, and reserves the guest seat in one operation. An exact authorized retry can retrieve the existing reservation with the scoped retry proof. Room/session credentials are handled at the service boundary. See the [wire contract](docs/protocol.md) and [threat model](docs/threat-model.md).

The browser session and Node backend can run independently. Rooms composes those interfaces through a same-origin API and expiring, per-generation signaling mailboxes, with a loopback demo and Vercel configuration. The backend service uses one versioned record per room to couple invitation consumption, guest reservation, and readiness updates. See the [Core usage guide](examples/basic-p2p/README.md), [backend guide](docs/backend.md), and [roadmap](ROADMAP.md).
