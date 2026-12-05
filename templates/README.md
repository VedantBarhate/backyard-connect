# Vercel templates

Copy the folder for your connection model into your application repository and merge its environment variables and routes. Each template runs its functions on Node 24. Use the Other framework preset for a standalone template, or integrate the route files with your application's current build.

1. Obtain the SDK archive using the [SDK installation guide](../docs/sdk.md#install-in-an-application-repository). If using the template manifest, save the archive as `backyard-connect.tgz` next to `package.json` and run `npm install`. In an existing app, add the SDK to your own manifest and keep its lockfile and any local archive in the deployment build context.
2. Serve your browser application from the same project as its local API. Use the corresponding SDK browser entry point.
3. Connect Upstash through Vercel Marketplace and set the server-only Production variable `BACKYARD_OWNER_PASSPHRASE`. For Federation, set matching application IDs and versions. The peer origin allowlist in `.env.example` is optional. The [SDK guide](../docs/sdk.md#deployment) documents credentials, exact origins, and Redis configuration.

Rooms serves `/api/rooms`. Federation serves `/api/federation` and `/api/federation/peer`. Federation requires independent storage, credentials, and an exact own origin at each deployment. If the application sets a Content Security Policy, allow HTTPS connections in `connect-src` for invite-based discovery, or list the destinations for the restricted mode.

Use the [application self-hosting guide](../docs/self-hosting.md) to document the deploy flow for your app. The [Stage 7 report](../docs/stages/stage-07-report.md) covers hosted demo verification.
