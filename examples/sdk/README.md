# Minimal SDK consumers

These TypeScript examples import the installed SDK through its public subpaths. The connection helpers use the same `ConnectedSession` API for all three models.

- [Core](core.ts) creates a WebRTC peer and lets the application forward signals.
- [Rooms](rooms.ts) uses the same-origin Rooms handler.
- [Federation](federation.ts) uses the local Federation handler and the configured remote origins.

See the [SDK guide](../../docs/sdk.md) for exact install and configuration steps. The `pnpm test:sdk` command copies these examples into three external temporary projects, installs the tarball, and connects real browser peers.
