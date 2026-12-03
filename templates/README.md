# Vercel templates

Copy the folder for your connection model into your application repository and merge its environment variables and routes. Each template runs its functions on Node 24. Use the Other framework preset for a standalone template, or integrate the route files with your application's current build.

1. Run `pnpm pack:sdk` in Backyard Connect. Copy the resulting tarball into the template root as `backyard-connect.tgz` and run `npm install`. Make the same archive available in the deployment build context.
2. Serve your browser application from the same project as its local API. Use the corresponding SDK browser entry point.
3. For Rooms, connect Upstash through Vercel Marketplace and set the server-only Production variable `BACKYARD_OWNER_PASSPHRASE`. For Federation, configure the server settings from its `.env.example`. The [SDK guide](../docs/sdk.md#deployment) documents credentials, exact origins, and Redis configuration.

Rooms serves `/api/rooms`. Federation serves `/api/federation` and `/api/federation/peer`. Federation requires independent storage and credentials at each deployment and reciprocal exact origins. If the application sets a Content Security Policy, include each configured remote origin in its `connect-src` directive.

Live Vercel deployment and hosted Upstash testing belong to [Stage 7](../docs/feasibility/README.md).
