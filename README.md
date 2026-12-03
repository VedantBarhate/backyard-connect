# Backyard Connect

Backyard Connect is a self-hostable TypeScript toolkit in development for private, real-time communication between two browsers. Its architecture uses WebRTC data channels to carry application messages.

- **Core** provides peer transport for applications that supply their own signaling.
- **Rooms** lets an owner invite a guest to a private room on one deployment.
- **Federation** lets users on independently hosted deployments connect using a Smart Room Code.

Application developers choose the connection module that fits their app. The design supports independent hosting without a central Backyard-operated service.

## Development

Use the Node.js version in [.node-version](.node-version) and the pnpm version in [package.json](package.json).

```sh
pnpm install --frozen-lockfile
pnpm check
```

`pnpm check` runs lint, the workspace build, type checks, and smoke tests. The workspace build generates the package exports used by the type checks and tests.

## Use the SDK in your app

Run `pnpm pack:sdk` and install the generated tarball in your application repository. Import `backyard-connect/core`, `backyard-connect/rooms`, or `backyard-connect/federation` for the workflow you need. See the [SDK guide](docs/sdk.md) and [Vercel templates](templates/README.md).

## Try the Core demo

Run `pnpm demo:p2p` and open the printed loopback URL in two browser tabs. Exchange the offer, answer, and ICE signals by copying the JSON between tabs, then send a message or measure a ping. The local server serves the demo assets. Signaling is manual and messages travel through WebRTC.

See the [Core usage guide](examples/basic-p2p/README.md) for the full demo, signaling adapter, and browser test instructions.

To try owner login, guest invitations, and automatic WebRTC signaling, use the [Rooms demo](examples/rooms-demo/README.md).

To connect two independent local instances with a Smart Room Code, use the [Federation demo](docs/federation.md).

For Node.js applications, the [Core backend guide](docs/backend.md) covers owner sessions, room admission, readiness, rate limits, and the memory and Redis adapters.

See the [handoff](BACKYARD_CONTEXT.md), [architecture](ARCHITECTURE.md), [roadmap](ROADMAP.md), and [current progress](PROGRESS.md).

Licensed under the [MIT License](LICENSE).
