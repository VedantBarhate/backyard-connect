# Rooms module

Import `createRoomsClient` from the browser entry `@backyard-connect/rooms`. Create a server handler through `@backyard-connect/rooms/server` with the Stage 3 backend and the same atomic store. The connection module runs on one origin. It assumes the deployment owns the origin, datastore namespace and cookie policy.

| Browser operation | Behavior |
| --- | --- |
| `login(passphrase)`, `logout()` | Start or revoke the owner session through an HTTP-only cookie. |
| `createRoom()`, `renewInvitation(roomId)` | Use the owner session to create or reissue a scoped invitation. |
| `joinRoom(code)` | Admit a guest with the full code. An ambiguous network response can be retried on the same client with the same proof. The returned `GuestAccess` holds the credential needed for explicit resume. |
| `resumeOwner(roomId)`, `resumeGuest(access)` | Verify the retained credential and restart the signaling generation when a guest is present. |
| `RoomSession` | Implements Core's connected-session interface and adds room snapshots, seat readiness, ping, ICE path, reconnect and leave. |

The local invitation format is `byr1.<room-id>.<invitation-token>`. This is a bearer credential intended for private sharing. Keep it out of URLs, analytics and logs. The server only stores the token digest in the room record.

The API uses same-origin JSON POST requests. Exact Origin validation and the HTTPS `__Host-` cookie with `Secure`, `HttpOnly` and `SameSite=Strict` protect owner requests. Guest credentials are accepted in the Authorization header and are scoped to one room. Requests are bounded before parsing. Login, admission, sync, writes and readiness controls have rate limits. Vercel supplies the trusted requester address, while the loopback demo uses the socket address.

The backend assigns a generation on guest admission, departure and explicit reconnect. Each signaling write is scoped to the sender and active generation. A poll reads the opposite seat's mailbox, with cursor pagination. Each mailbox expires two minutes from generation start or when the room expires, whichever comes first. The current limits are 129 messages and 384 KiB of signal JSON per sender and 16 messages per read. Exact repeats of an accepted signal in the same generation are idempotent. Core validates SDP and ICE inputs again when it negotiates.

The owner initiates Core negotiation and the guest answers. Application payloads use Core's WebRTC channels when available. The client polls more frequently during negotiation and uses a slower interval after connection. Network errors back off. Core can recover a transient interruption on its existing connection. Explicit reconnect or reload starts a fresh negotiation with readiness cleared. If the signaling window expires before the peer connects, Rooms closes that unfinished peer and reports the signaling error `signaling-window-expired`. Calling `reconnect()` opens a fresh generation with the existing room credential. An established data channel remains usable after normal mailbox expiry. The room and its membership remain valid until departure, close, or expiry. Disconnecting locally stops polling and closes the local peer while keeping the session available to resume. Guest leave frees the seat and consumes the old invitation permanently. Owner leave closes the room.

The hosted demo automatically tries an HTTPS data relay when WebRTC reports a transport failure. Both seats join the relay through the existing room API, using the existing Redis store. A dedicated bounded queue separates relay payloads from SDP and ICE signaling. See [SDK relay behavior and privacy](sdk.md#https-fallback-for-rooms-and-federation).

A live site's operator should measure function requests and Redis commands for the configured polling interval and validate immediate cross-worker authorization reads. The [demo and deployment guide](../examples/rooms-demo/README.md) has the reproducible steps.
