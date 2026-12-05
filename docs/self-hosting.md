# Prepare your application for self-hosting

Your application repository contains the browser app, any required server routes, and the pinned Backyard Connect dependency. Players fork that repository and deploy their own copy. The Backyard Connect demos show the integration and can be used as references.

## For application developers

1. [Install the SDK](sdk.md#install-in-an-application-repository) in your application repository. Commit your dependency manifest and lockfile. If the dependency points to a local `.tgz`, include that archive in the application repository or deployment build context so a fork can build it.
2. Choose the connection model. Core needs the signaling path you implement. For Rooms or Federation, use the [Vercel templates](../templates/README.md) to add the API routes. Keep server settings out of the browser bundle.
3. For Federation, provide the application ID and exact application version through your app's server configuration or [document the matching environment values](sdk.md#federation-on-vercel). Use the same application ID and exact version on both deployments. The player shares a Smart Room Code to connect.
4. In your app's README, specify the Vercel root directory and framework preset, Node.js version, build settings, and any app-specific environment variables. Describe who hosts and how the second player joins. Keep credentials in environment variables and put only placeholders in `.env.example`.

## What players do on Vercel

1. Fork the **application repository** and import the fork into Vercel. Follow the app's build instructions. For the Backyard Vercel adapters, use Node.js 24 and leave Vercel system environment variables enabled so the adapter can read the stable production domain.
2. For Rooms or Federation, connect an Upstash database through the Vercel Marketplace and add `BACKYARD_OWNER_PASSPHRASE` as a server-only **Production** variable. Use at least 12 characters. For Federation, each deployment uses its own database and passphrase. Follow the app's README for any additional settings.
3. Redeploy after setting up the environment variables and open the stable production domain. With Rooms, the owner signs in and the guest opens the invitation on that same deployment. With Federation, both players sign in on their own deployments. One creates a room and the other joins with its Smart Room Code.

See the [Rooms settings](sdk.md#rooms-on-vercel) and [Federation settings](sdk.md#federation-on-vercel) for the full configuration.

## When a relay is needed

Some networks cannot establish a direct WebRTC connection. Follow the [managed TURN setup](sdk.md#managed-turn) if the app uses the Vercel adapter. With Rooms, the owner configures TURN on the shared deployment. With Federation, the deployment that creates the room supplies temporary TURN credentials for both players. If either deployment can create a room, configure both. A relay can add latency, so test from the networks your players use.
