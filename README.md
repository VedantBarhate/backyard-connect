# Backyard Connect

Backyard Connect is a TypeScript SDK for building two-player browser games and other two-peer apps. It provides WebRTC data channels for text, JSON, and binary messages, with optional room admission and signaling that you host alongside your app.

## Choose a connection model

| Module | Use it when | Browser import |
| --- | --- | --- |
| **Core** | Your app already has a way to exchange connection information. Core can run without a Backyard backend or database. | `backyard-connect/core` |
| **Rooms** | One person hosts the app and invites a guest to that deployment. | `backyard-connect/rooms` |
| **Federation** | Both people host their own copy of the app and connect using a Smart Room Code. | `backyard-connect/federation` |

## Add the SDK to your app

Use Node.js 24 and run this in your application repository to install the [GitHub prerelease](https://github.com/VedantBarhate/backyard-connect/releases/tag/v0.1.0-alpha.0).

```sh
npm install https://github.com/VedantBarhate/backyard-connect/releases/download/v0.1.0-alpha.0/backyard-connect-0.1.0-alpha.0.tgz
```

Follow the [SDK quickstart](docs/sdk.md) for examples and [source build instructions](docs/sdk.md#build-from-source). Choose a browser entry point above and, for Rooms or Federation, add the corresponding server handlers. Your app defines its UI, game rules, and state synchronization.

Use the [Vercel templates](templates/README.md) to add the API routes to your app. The [self-hosting guide](docs/self-hosting.md) explains what to include in your app's README so players can fork **your app's repository** and deploy it. The app's dependency and lockfile let Vercel install the SDK as part of the build.

## See how it works

- [Minimal SDK examples](examples/sdk/README.md) show how to integrate Core, Rooms, and Federation in an app.
- [Core demo](examples/basic-p2p/README.md) shows a standalone connection with manual signaling.
- [Rooms demo](examples/rooms-demo/README.md) shows owner login, guest invitations, and automatic signaling on one deployment.
- [Federation demo](docs/federation.md) shows how two independent deployments pair using a Smart Room Code.

## Scope and support

A session connects two online peers. Direct connections depend on both networks. Configure [TURN](docs/sdk.md#managed-turn) when a relay is needed. The [verification report](docs/stages/stage-07-report.md) records hosted results, relay latency, and skipped checks.

Find implementation details in the [architecture](ARCHITECTURE.md), [protocol guide](docs/protocol.md), and [backend guide](docs/backend.md). For repository setup and tests, see [Contributing](CONTRIBUTING.md). See the [security policy](SECURITY.md) for vulnerability reports and the [changelog](CHANGELOG.md) for release changes.

Licensed under the [MIT License](LICENSE).
