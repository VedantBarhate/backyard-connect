# Backyard Connect SDK

Prerelease SDK for developers building two-peer browser applications. Install the packed `.tgz` in your application repository. Use ES modules and Node.js 24 for server tooling.

- `backyard-connect/core` provides WebRTC peer sessions with application-supplied signaling.
- `backyard-connect/rooms` and `backyard-connect/rooms/server` provide same-origin Rooms.
- `backyard-connect/federation` and `backyard-connect/federation/server` provide cross-origin Federation.
- `backyard-connect/core/server` and `backyard-connect/adapters/*` provide the Node backend and storage or hosting adapters.

Each browser entry can be bundled independently. Server and adapter subpaths require Node. See the [SDK guide](https://github.com/VedantBarhate/backyard-connect/blob/main/docs/sdk.md) for usage and the [self-hosting guide](https://github.com/VedantBarhate/backyard-connect/blob/main/docs/self-hosting.md) for preparing your application repository for deployment by players.
