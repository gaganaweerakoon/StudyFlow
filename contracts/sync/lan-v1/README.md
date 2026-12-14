# StudyFlow local pairing v1

This contract wraps [SYNC-01](../v1/README.md) envelopes on a reliable, ordered connection over local Wi-Fi or a phone hotspot. Windows is the listening host. Android starts the connection. Discovery and the socket framing are outside this contract. Both sides require version 1 and the `sync-v1` feature. Unsupported versions or features fail before a workspace payload is accepted.

## Enrollment

A platform-backed Windows key provider or Android Keystore creates a non-exportable P-256 signing key. Authenticated enrollment binds its public key to the verified StudyFlow account and workspace. The verifier uses an explicitly trusted enrollment authority and current device membership available from verified platform state. Every connection checks both devices’ enrolled owner scope, expiration, device membership and possession of their signing key. The local account session must be active throughout.

A credential has the following fields in its signing order. The order of object keys on the wire may vary.

| Field | Form |
| --- | --- |
| `project`, `uid`, `workspace`, `deviceId` | Case-sensitive SYNC-01 identifiers |
| `platform` | `windows` or `android` |
| `label` | Display name, 1–80 UTF-16 code units, with a non-whitespace character and without controls, format characters or unpaired surrogates |
| `publicKey` | Base64url encoding of the 65-byte uncompressed P-256 point `04 || X || Y` |
| `expiresAt` | Unix epoch milliseconds as a JSON safe integer |
| `proof` | Enrollment proof, encoded as unpadded base64url |

The signed enrollment profile uses ECDSA with SHA-256. `proof` is the authority’s 64-byte signature over `D("enrollment", credential fields excluding proof)`. Signatures are IEEE P1363, a 32-byte unsigned big-endian `r` followed by a 32-byte unsigned big-endian `s`. A Kotlin adapter may convert DER signatures produced by the platform provider, or use a provider exposing P1363 directly. Signing APIs receive the message bytes and hash them once as part of ECDSA with SHA-256.

## Encoding and cryptography

- Fields sent on the wire are named JSON members. Listed message schemas require exactly those members. Binary values use unpadded base64url with canonical trailing bits.
- `D(a, b, …)` is the UTF-8 encoding of the JSON array `["studyflow-lan",1,a,b,…]` with no whitespace outside strings, unescaped Unicode and decimal integers. Escape string contents as in JSON, leaving forward slashes unescaped. Use the literal field order shown here for each use of `D`.
- P-256 public keys use the point encoding above. The ECDH result is the 32-byte unsigned big-endian affine X coordinate, with leading zeroes as needed. Generate a fresh ECDH key for each attempt. Validate the peer point through the platform cryptographic provider.

### Invitation and hello

An invitation is a JSON object with `version:1`, `pairId`, `secret`, `expiresAt`, and `ephemeralKey`. The host generates a 20-byte random secret and a fresh ephemeral key. The pair ID is the base64url encoding of the first 16 bytes of SHA-256 of `D("invitation", secret)`. The invitation expires after two minutes. The host accepts only one authenticated use. Creating a new invitation cancels the previous invitation and its unfinished host pairing.

Use the invitation object in the QR application payload. The manual code is the 31-character case-sensitive string `SF1-` followed by the same secret. Supply the endpoint address separately or put it in an outer QR application envelope. The host limits well-formed attempts against each invitation to five, independent of network address. The manual code is distinct from the six-digit comparison code and is never sent to the endpoint. Keep invitations, manual codes, and comparison codes out of logs.

The client sends a hello object.

```json
{"version":1,"feature":"sync-v1","mode":"pair","pairId":"…","ephemeralKey":"…","authenticator":"…"}
```

With mode `pair`, the client uses the invitation secret. With mode `resume`, it uses the stored 32-byte resumption secret and the original pair ID. `ephemeralKey` is the client’s fresh point. `authenticator` is HMAC-SHA256 keyed by the decoded secret and computed over `D("hello","sync-v1",mode,pairId,clientEphemeralKey)`. The host verifies it before accepting the hello. For an invitation, the host uses its invitation’s key pair. For resume, it generates a fresh one. The client compares the host key to the QR key when supplied.

### Derived keys and encrypted proofs

Compute the transcript as base64url SHA-256 of `D("handshake","sync-v1",mode,pairId,clientEphemeralKey,hostEphemeralKey)`. Derive 192 bytes with HKDF-SHA256 using the ECDH result as input keying material, SHA-256 of `D("salt", secret)` as salt, and `D("keys", transcript)` as info. Slice using zero-based byte offsets.

| Bytes | Use |
| --- | --- |
| 0–31 | Host control AES-256-GCM key |
| 32–63 | Client control AES-256-GCM key |
| 64–95 | Host application frame AES-256-GCM key |
| 96–127 | Client application frame AES-256-GCM key |
| 128–159 | Resumption secret retained from the initial pairing only |
| 160–163 | Unsigned big-endian integer modulo 1,000,000, displayed with six digits on initial pairing |
| 164–191 | Reserved material |

For AES-256-GCM, the nonce is four zero bytes followed by the sequence as an unsigned eight-byte big-endian integer. Additional authenticated data is `D(kind, transcript, senderRole, sequence)`, where `kind` is `control` or `frame` and `senderRole` is `host` or `client`. The ciphertext bytes include the trailing 16-byte authentication tag.

Each side builds a proof object with `credential` and `signature`. The signing key signs `D("owner-proof", transcript, senderRole, all credential fields in signing order, enrollment proof)`. Verify both the enrollment proof and this signature. Compare the entire owner scope with the active local owner. Reject the local device’s own ID or signing key as the peer. When resuming, require the peer device ID, platform and public key to match the stored pin.

| Order | Sender | Wire object | AES control sequence | Plaintext JSON |
| --- | --- | --- | --- | --- |
| 1 | Host | `{version:1, ephemeralKey, ciphertext}` | 0 | Host proof object |
| 2 | Client | `{version:1, kind:"proof", ciphertext}` | 0 | Client proof object |
| 3 | Client | `{version:1, kind:"confirmation", ciphertext}` | 1 | String `"confirmed"` |
| 4 | Host | `{version:1, kind:"ready", ciphertext}` | 1 | String `"ready"` |

Each pairing confirmation follows a user’s positive comparison of both displayed codes and verified device identities. Resume uses verified pinned credentials and skips the comparison UI. Control plaintext is bounded to 4,096 bytes. Pairing and resumption attempts have a two-minute deadline.

### Data frames

After completing the handshake, each direction starts at sequence 1. Data frames use `{version:1, sequence, ciphertext}` and the sender’s application key. A frame carries up to 65,536 plaintext bytes and may carry binary bytes or UTF-8 JSON. Cap session use at 65,536 frames per direction, one hour, or the earlier credential expiry. Reject authentication failures, replay and nonconsecutive sequence numbers. The socket must deliver frames in order and serialize seal and open operations in each direction. Bound framed input bytes before JSON parsing. Bound pages by both the SYNC-01 record count and the UTF-8 byte length of the complete response.

## Recovery and integration

Persist the peer pin and resumption secret in owner-scoped, platform-protected storage using a transaction fenced by the live owner generation. The TypeScript adapter provides `transactionalLanPeerStore` to apply the storage rules inside that transaction.

A client saves a pending record before sending confirmation. The host saves the paired record after authenticating the confirmation and applying its own approval. The client promotes the pending record after authenticating ready. After a lost ready, resume can promote the client’s existing record. If the confirmation never reached the host, begin with a fresh invitation. A successful pairing to the same pin supersedes older pending attempts. Never reuse the initial ephemeral key, old session keys, or sequence numbers after resuming.

On IP change, phone lock, laptop sleep or connection loss, close the channel, interrupt pending handshakes and reconnect to the authenticated peer at its current endpoint. A fresh handshake starts new frame counters. The stable pair ID scopes the persisted SYNC-01 cursor and receipts independently of frame counters. Send the original operation ID after a lost receipt. The receiving replica validates the exact owner and device on every operation and commits receipt, change, conflict or cursor outcomes in its owner transaction. Recheck channel and owner generation before dispatch and inside the destination transaction. Update the UI’s last verified exchange only after the authenticated result is committed.

Unpairing closes the active channel, drops outstanding invitations and atomically tombstones the pair and its enrolled signing key. The listening endpoint closes exposure for that peer and cancels outstanding work for its channel. Keep study records and queued independent edits. A reinstalled device must enroll a new key, and a different owner needs a separate pairing. When a membership revision is unavailable offline, honor the platform’s verified offline validity interval and local revocations. The UI can keep independent study available while prompting for renewed proof.

Use this transport only for the new paired-local SYNC-01 route. Legacy calendar and timer capabilities stay on their existing route and have no LAN v1 workspace authority. Local and independent modes cause no automatic cloud sync, Calendar publication, Drive backup or AI request.

## Test vectors

[vectors.json](vectors.json) contains synthetic initial and resume transcripts, deterministic test ECDH keys, signed credentials, encrypted controls and an application frame. The expected bytes were generated with Node’s OpenSSL-backed primitives and are verified by the Web Crypto port. Import the ephemeral JWKs or use their raw scalars and public coordinates in a native test. Run `node --test src/sync/lan/*.test.mjs` from the repository root. Installed Windows and Android, native key providers, endpoint behavior and physical hotspot scenarios require separate verification.

The primitive references are [Web Cryptography API](https://www.w3.org/TR/webcrypto-1/) and [RFC 5869](https://www.rfc-editor.org/rfc/rfc5869).

## Independent JVM verification

Use a disposable directory with Node 24, Kotlin 2.1.20 and JDK 21. Set
SERIALIZATION_CP to the JVM core and JSON jars for kotlinx.serialization
1.8.1, separated by the platform classpath delimiter. From the repository
root on Linux run the following.

```sh
out=$(mktemp -d)
dir=contracts/sync/lan-v1
node "$dir/client-frames.mjs" > "$out/reverse.json"
kotlinc "$dir/LanJvmVectorReview.kt" -cp "$SERIALIZATION_CP" -d "$out/check.jar"
kotlin -cp "$out/check.jar:$SERIALIZATION_CP" LanJvmVectorReviewKt "$dir/vectors.json" "$out/reverse.json"
```

Both handshakes must pass, including matching host and client plaintext,
different keys after resumption, and rejection across sessions. Synthetic
test keys are public. Never use the test key material in any installation.
This checker is test-only JVM code. Android Keystore and Windows CNG require
separate device runs.
