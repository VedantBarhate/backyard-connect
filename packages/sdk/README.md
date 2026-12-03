# Backyard Connect SDK

Private prerelease for local installation from a packed tarball. Use ES modules and Node 24 for server tooling.

- `backyard-connect/core` provides WebRTC peer sessions with application-supplied signaling.
- `backyard-connect/rooms` and `backyard-connect/rooms/server` provide same-origin Rooms.
- `backyard-connect/federation` and `backyard-connect/federation/server` provide cross-origin Federation.
- `backyard-connect/core/server` and `backyard-connect/adapters/*` provide the Node backend and storage or hosting adapters.

Each browser entry can be bundled independently. Server and adapter subpaths require Node. See the source repository's [SDK guide](https://github.com/VedantBarhate/backyard-connect/blob/main/docs/sdk.md) for installation and configuration.
