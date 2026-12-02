# Protocol sketch

Stage 1 defines an internal signaling schema at version 1 for later transport work. Each message carries `version` and an `exchangeId` used to correlate messages within one exchange. The exchange ID is an opaque identifier, with up to 128 ASCII letters, digits, underscores, or hyphens.

| Kind | Required fields |
| --- | --- |
| `description` | `role` of `offer` or `answer` and an `sdp` string of at most 64 KiB in UTF-8 |
| `candidate` | A normalized ICE record (`candidate`, `sdpMid`, `sdpMLineIndex`, `usernameFragment`) or `null` for end of candidates |

Candidate strings are limited to 4 KiB in UTF-8. The nullable candidate identifiers are limited to 128 UTF-8 bytes and the nullable media-line index is an integer in the unsigned 16-bit range. Unknown properties and unsupported versions fail validation. The schema checks the shape of an SDP or candidate string. Browser WebRTC APIs interpret its contents. HTTP body limits must be enforced before parsing an envelope.

For the future HTTPS mailbox, use a bounded sequence per sender, a cursor for reads, and expiry after a short setup window. Stage 2 will establish handling for out-of-order ICE and duplicate delivery. Stage 5 will define application compatibility, the versioned Smart Room Code, and the mailbox protocol. The code is expected to carry a public HTTPS origin, room identifier, and opaque invitation credential. The two deployments retain their own authentication systems.

Frame format, effective payload limits, negotiation behavior, and recovery timeouts remain provisional pending browser and deployment evidence.
