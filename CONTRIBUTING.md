# Contributing to Backyard Connect

Use GitHub Issues for bug reports and feature requests. For a bug, include the SDK version or commit, the connection model, your browser and Node.js versions, and steps to reproduce it. If connectivity is involved, include the observed connection state and whether the path was direct or relayed if known. See the [security policy](SECURITY.md) for vulnerability reports.

## Local development

Use the Node.js version in [`.node-version`](.node-version) and the pnpm version in [`package.json`](package.json). Run these commands from the repository root.

```sh
pnpm install --frozen-lockfile
pnpm check
```

For changes to browser behavior, install the CI browsers and run the relevant regression scripts.

```sh
pnpm exec playwright install chromium firefox
pnpm test:browser
pnpm test:rooms
pnpm test:federation
```

See the [CI workflow](.github/workflows/ci.yml) for the Firefox matrix and the [SDK guide](docs/sdk.md#verify-the-packed-sdk) for clean consumer tests. In a pull request, describe the change, list the checks you ran, and update any documentation affected by the change.
