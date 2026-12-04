# Threat model

Protect owner identity and credentials, room privacy, invitation and session credentials, availability of the guest seat, and the integrity of signaling and application data. Trust boundaries sit between browsers, local and remote deployments, and provider storage and relay services.

| Threat | Required design control |
| --- | --- |
| Invitation leakage or replay | Use high-entropy scoped invitations with short expiry, digest storage, atomic consumption and guest-seat reservation, and a distinct short-lived session credential. Keep credentials out of URLs and logs. |
| Concurrent joining and request retries | Reserve and consume as one atomic transition. Bind an authorized retry to the original attempt without granting another seat. Test simultaneous joins and lost-response retries. |
| Owner account abuse | Keep passphrase verification and cookie issuance on the owner's own deployment, use a suitable password verifier and rate limits, and enforce expiry and CSRF protections for owner operations. |
| Untrusted remote origins | Parse and constrain remote HTTPS origins before contacting them. Narrow CORS to signaling routes, validate the endpoint and request limits, and use scoped authorization independent of Origin. The Stage 1 probe uses an explicit test-origin allowlist. Arbitrary independent deployments need a documented production policy. |
| Signaling abuse | Bound body sizes before parsing and cap candidates, poll rate, mailbox entries, and expiry. Validate versions and scope. Avoid logging SDP/ICE and bearer credentials. |
| SSRF | The browser contacts the creator. If a future server proxy becomes necessary, enforce public destination and redirect policies and validate addresses at connect time. |
| Relay or transport failure | Allow ICE configuration per deployment and report failure when no usable path is available. Rooms and Federation can opt into a bounded HTTPS fallback. A peer or provider may observe network metadata. |
| HTTPS relay payload disclosure or queue abuse | Authorize each exchange against the current room generation and seat. Bind Federation's guest bearer to the admitted origin. Cap polling, frame size, batch size and queue depth, and discard acknowledged data. Trust the room creator and its datastore with HTTPS relay payloads. Disable the fallback for apps that require WebRTC-only payload transport. |
| Compromised app or signaling party | HTTPS and encrypted WebRTC protect transport. The application and its signaling origin must preserve integrity. V1 does not define a separate cryptographic peer-identity or anonymity system. |

The feasibility fixture handles synthetic data only. Its configured token and single Redis key exercise CORS, concurrent writes, and expiry. Production admission, identity, recovery, and abuse controls have their own implementation stages.
