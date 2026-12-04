# Shared Backyard TURN broker

Rooms and Federation use WebRTC for application data. A creator deployment can obtain short-lived TURN credentials for each admitted seat through this broker. Both browsers keep STUN and can use Cloudflare TURN over UDP or TURN over TLS on TCP port 443. ICE selects the path.

## Set up once as the Backyard operator

1. In Cloudflare Realtime, create a disposable TURN key for the pilot. Save the key ID and secret privately. [Cloudflare TURN credentials](https://developers.cloudflare.com/realtime/turn/generate-credentials/)
2. Import the repository into a single Vercel project. Select `examples/turn-broker` as Root Directory, enable source files outside that directory and system environment variables, then use the Other preset and Node 24.
3. Connect a primary Upstash database to the broker through Vercel Marketplace. This stores issuance counters. Add `CLOUDFLARE_TURN_KEY_ID` and `CLOUDFLARE_TURN_KEY_SECRET` as server-only Production secrets.
4. In each pilot Rooms or Federation project's general settings, copy the Vercel Project ID. Set `BACKYARD_TURN_PROJECTS` in the broker to these comma-separated IDs. Use the project IDs, rather than deployment domains. Deploy the broker. A request without a valid Vercel workload token returns HTTP 401.
5. Set `turnBrokerUrl` in [the shared demo configuration](../rooms-demo/turn-config.mjs) to the broker's stable **production** URL plus `/api/turn`. The exact URL is also the workload-token audience. Ship this public configuration once and redeploy both demos from that revision. For an isolated pilot you can instead set the optional `BACKYARD_TURN_BROKER_URL` on the pilot projects.

Approved room hosts use their usual Vercel and Upstash workflow. They need no Cloudflare credentials. Hosted creator deployments need Vercel workload OIDC in Production. Federation uses the creator's broker access for both seats, so approve both projects when testing with the roles reversed. A broker URL is blank in the repository until an operator supplies the live endpoint.

## Verify the pilot

- Join a Rooms session on the same network. Check the path displayed beside the connection state and try text, sample bytes and ping.
- Repeat on the previously failing Wi-Fi and mobile-data combination. A successful session labelled **TURN relay** verifies relay use. Repeat for Federation, then reverse which deployment creates the room.
- Run the [forced external ICE probe](../../docs/feasibility/stage-07-live.md#3-verify-external-ice-paths) once with only the UDP URL and once with only the TLS-on-443 URL. Record candidate types and ping. The hosted demo label distinguishes direct from TURN and the isolated probe distinguishes relay transports.
- Adjust the trial or end it through the operator's allowlist and Cloudflare key controls. Avoid including request headers, TURN credentials, raw ICE data or invitation codes in the test record.

The broker verifies Vercel signatures, the exact audience and signed Production project claims. It caps issuance at 12 grants per project per minute and 100 grants across the broker per 24-hour window. Credentials last 30 minutes, covering the demos' default room lifetime. Room routes also authenticate and rate-limit each active seat and generation. A grant is usable until it expires. Minting caps limit issuance, and Cloudflare usage billing still depends on relayed bandwidth. Restrict the pilot to known projects and monitor the provider usage before opening it to a wider group. [Vercel OIDC](https://vercel.com/docs/oidc/api) ? [Cloudflare TURN service](https://developers.cloudflare.com/realtime/turn/)
