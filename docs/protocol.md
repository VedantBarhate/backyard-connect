# Protocol sketch

The Core browser transport uses the internal signaling schema at version 1. Each message carries `version` and an `exchangeId` used to correlate messages within one exchange. The exchange ID is an opaque identifier, with up to 128 ASCII letters, digits, underscores, or hyphens.

| Kind | Required fields |
| --- | --- |
| `description` | `role` of `offer` or `answer` and an `sdp` string of at most 64 KiB in UTF-8 |
| `candidate` | A normalized ICE record (`candidate`, `sdpMid`, `sdpMLineIndex`, `usernameFragment`) or `null` for end of candidates |

Candidate strings are limited to 4 KiB in UTF-8. The nullable candidate identifiers are limited to 128 UTF-8 bytes and the nullable media-line index is an integer in the unsigned 16-bit range. Unknown properties and unsupported versions fail validation. The schema checks the shape of an SDP or candidate string. Browser WebRTC APIs interpret its contents. HTTP body limits must be enforced before parsing an envelope.

For the future HTTPS mailbox, use a bounded sequence per sender, a cursor for reads, and expiry after a short setup window. Core serializes signaling operations, buffers unique early ICE candidates, and ignores replayed descriptions and candidates for the active exchange. Stale candidates for another exchange are ignored after selecting an exchange. Null and empty candidates are advisory completion markers so that reordered delivery cannot suppress a late candidate. Stage 5 will define application compatibility, the versioned Smart Room Code, and the mailbox protocol. The code is expected to carry a public HTTPS origin, room identifier, and opaque invitation credential. The two deployments retain their own authentication systems.

## Core data frames

The reliable channel is ordered with default retransmission behavior. The optional unreliable channel is unordered with zero retransmissions. Both channel labels identify framing version 1. Each application message occupies one binary WebRTC data-channel frame.

| First byte | Following bytes |
| --- | --- |
| 1 | UTF-8 text |
| 2 | UTF-8 JSON |
| 3 | Raw binary payload |
| 4 | Big-endian unsigned 32-bit ping ID |
| 5 | Matching pong ID |

Ping and pong use the reliable channel and are consumed by Core. Malformed frames and input over the configured receiver limit are reported and discarded. The default application payload limit is 16 KiB, excluding the first byte. The sender also respects the negotiated SCTP maximum. Core applies the configured outbound buffer ceiling per channel, including headers, and returns backpressure without enqueuing another copy. Peers using different limits should send within the smaller limit.

One peer starts the exchange and the other answers. The initial connection has a bounded setup window. A transient native disconnect can recover on the same connection. Simultaneous offers, ICE restarts, and renegotiation require a new session or later workflow support. Protocol and payload limits remain private to the v1 workspace. [WebRTC specification](https://www.w3.org/TR/webrtc/)
