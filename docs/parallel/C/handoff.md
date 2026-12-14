# C • SYNC-01 v1

Base 2fe99d2f4a6302def136004b156d6fd71ef798d3. SF-C-001 introduces
[one shared trace](../../../contracts/sync/v1/pilot.json) and
[encoding](../../../contracts/sync/v1/README.md). Node 24 from repository root
runs `node --test src/sync/*.test.mjs`. No production route is enabled.

- A and Neon — consume the JSON directly in Kotlin, compare all receipts and final state and return installed DB alias, digest and replay evidence.
- B — supply verified project, UID, workspace, enrolled device and monotonic session generation. Need per-owner atomic snapshot replacement including outbox, accepted journal, per-route cursors and review queue with generation check inside commit.
- D — map subject, task, planner and historical focus fields to ID-based commands. Review explicit detach, recurring identity, breaks and correction semantics. Keep Calendar effects separate.
- E — wire only after gates pass. Use separate local and delivery status, disable unsupported routes. Confirm verifier and diagnostic consumers.

B session port at base, A/D/E pending. A04 needs backup canaries from B. A05 needs installed replay. A06 needs hotspot devices. A13 needs emulator and switch tests.

## SF-C-002 • emulator only

[SF-C-001](https://github.com/gaganaweerakoon/StudyFlow/commit/b8ccc46e305a4824fea35c3529b7e83f21124f13)
is the shared fixture revision. See server/sync/README.md for A13 reproduction.
E can inject Admin Auth into server/auth/sync.mjs verifySync(auth, project,
bearer, workspaceId). Require current enrollment and service-specific scope in
the transaction, as demonstrated by server/sync/exchange.mjs. This API does
not grant assistant or Calendar access. A/B need per-device proof at refresh.
B's Repository CAS and D's local operation port now available. No installed
or live evidence. Direct workspace writes remain closed.

## SF-C-003 • v1 remains compatible

[SF-C-002](https://github.com/gaganaweerakoon/StudyFlow/commit/6e9907dd9f313a9570adc5079a16abb2181df5b3)
and [CI](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/49235216944) passed.
A and Neon can add contracts/sync/v1/manual-focus.json after the subject alone.
Confirmed for D and E — authorized past Pip input maps to manual. Preserve pip
only in private history. E's existing projection is compatible. Use one projection
per operation. Never run two independent outboxes for the same study write.

D/E may use prepareStudySync from src/sync/study.ts for individual D commands
on a private draft. Bind command, study snapshot and journal to the same verified
session. Commit returned next, receipt, journal and eligible operation together
under B's epoch. Reuse the durable envelope verbatim on retry. Supply explicit
capture method and recurrence when needed. Bulk retiming and undo after
tombstone need review. Keep them local until supported. Kotlin regression matched
21 original results and both daily split totals. Add version-first pause and
series uniqueness checks from the v1 README.

## SF-C-004 • quota and authorization

[SF-C-003](https://github.com/gaganaweerakoon/StudyFlow/commit/253ad89f187f49e71ea77df5586601645b2f54e4)
preserves the original Kotlin trace. A — a scratch extension with a valid digest
and protocolVersion 2 was accepted by Replay.kt. Please add version rejection
before parsing and run the new validation examples. No change to the 21 results.

E — use emulatorFocusInbox in server/auth/focusInbox.mjs for fresh permission
lookup against verified membership. See server/sync/README.md. Recheck scope,
approval, expiry and original handle inside local commit. A revoked grant must
stop queued work. Never cache an online lease for later offline delivery.
B — project gen-lang-client-0903770013 applies only to the gated pilot.
Current checks require demo-studyflow with the exact DB-A identifier. No new
live registration. Quota.observe requires trusted cumulative usage outside this
process. Provider telemetry and billing remain disconnected.

## SF-C-005 • local replica schema 1

[SF-C-004](https://github.com/gaganaweerakoon/StudyFlow/commit/da25563df029eea17ae81fcbf021c236accdbde1)
and [source checks](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/49237135289) passed.
B/E — bind desktopStore from src/sync/desktop.ts once to the original verified
handle. Restrict native calls to Boundary.read(handle,"sync:replica:v1") and
Boundary.commit with that exact entity, operation sync:{nonce}, expected SQLite
revision and private value. Set envelope, derived and cursor to None. Use the
native validation in src-tauri/sync-store before commit. Keep one writer under
Boundary. The standalone SQLite harness must never open a second app writer.
Drain callbacks before invalidation. Only sync-approved operations enter Replica.
Use E's durable study outbox as the source. Mark that local handoff consumed
after Replica.commit succeeds. Replays use the identical saved envelope.

Construct Replica(sessions,session,store,transport). The transport receives
route, request and AbortSignal. Bind delivery to this handle and selected route
only. Use desktopSync.open on startup, reconnect or foreground. Call stop on
background and leave. Use select after owner confirmation. An independent
edit stays local until an explicit share(route,operationIds). After denial,
quota or schema mismatch resolve the cause and resume. A provisional ACK cannot
remove pending work before a matching ordered entry. Rebaseline preserves
drafts and refuses to lose previously confirmed history. Never compact v1.
Use account.status/revoke with B, diagnosticExport with E. No shared UI changed.

A — store each route's ordered entries, cursor, receipts and pending IDs with
the entity change. A peer route binds both peerId and pairId. Keep review ID
and drafts, resolve with other or an explicitly reviewed fresh replacement.
A new route cannot automatically publish another device's prerequisites.

## SF-C-006 • LAN v1 and enrollment

[SF-C-005](https://github.com/gaganaweerakoon/StudyFlow/commit/c51d6efda6f0c889dc80a12a13cdbe2458dbeda0)
introduced the owner-bound replay tests. A and Neon — implement the separate
LAN v1 framing and [pair and resume vectors](../../../contracts/sync/lan-v1/vectors.json)
per [contract](../../../contracts/sync/lan-v1/README.md). Do not import synthetic
keys outside tests. Keep the same SYNC-01 journal across network addresses.

B/E — server/auth/enrollment.mjs exposes createLanEnrollmentAuthority for the
demo project. Verify the online identity directly from B's native proof during
the opening attempt. Resolve device membership, workspace, registered public
key and generation from trusted enrollment state. The transient attempt owns
its AbortSignal. begin(handle) issues a 30-second challenge. Sign
enrollmentChallengeBytes with that device's key. issue(handle,{nonce,signature})
rechecks the attempt and membership before returning a signed 15-minute
credential. Verify the signature and pinned key locally before Boundary.finish.
Never trust a renderer to supply owner, device, epoch or workspace. Keep the
authority key server-side. A LAN credential grants no Firebase or assistant
access. An expired credential leaves independent work available.

Protect transactionalLanPeerStore via a generation-fenced platform vault.
Atomic updates must preserve pending pairing state and revoked key tombstones.
Stop channels immediately on session leave. Legacy companion has no sync role.

## SF-C-007 • Windows key provider

[SF-C-006](https://github.com/gaganaweerakoon/StudyFlow/commit/854e9ad62d89ec0897f04d5e2878191d67b55443)
provides the cryptographic vectors. B/E — use src-tauri/sync-keys as a private
path dependency at integration. Read its README. Construct DeviceScope from
verified_login and trusted registration, never the renderer. Before
Boundary.finish use EnrollmentAuthority::verify_windows with native time, the
pinned enrollment authority and the exact local WindowsDeviceSigner public
point. Require current membership and generation separately. Never expose
general signing or unprotection over IPC. A missing authority or lost key
requires authenticated enrollment. No pilot authority exists in this change.

## SF-C-008 • paired endpoint

[SF-C-007](https://github.com/gaganaweerakoon/StudyFlow/commit/535a99a737662e3972919cc86adb6cb053267afc)
supplies the Windows enrollment verifier. A — follow the [TCP message
contract](../../../contracts/sync/lan-v1/transport.md). JVM 21 independently
matched initial and resume vectors. Please exercise actual Android Keystore,
lock, airplane mode with Wi-Fi, address change, replay and unpair with work pending.

E — server/paired/endpoint.mjs exposes listenPaired for an explicit private
interface. This is a Node host with no automatic startup. Map storeFor to
boundPairStore, onChannel to the current pair transport, confirm to independent
UI confirmation observing its AbortSignal. Use the same B CAS row and
Replica::validate_owned. No pair secrets in the replica. Stop the listener
synchronously before switching modes or owners. listener.revoke also closes
the network route. Keep live routes disabled until native runtime integration.

For prerequisites from cloud or an earlier pair with the same two devices,
use reviewedSeed(...).preview on verified history. Show affectedEntityIds,
operationCount and destination, then approve that exact preview. Pull after
seeding. Never accept seed over the wire or skip explicit review of a conflict.

## SF-C-009 • disabled candidate

[SF-C-008](https://github.com/gaganaweerakoon/StudyFlow/commit/78ed6c5037f5af267edcd4bf82de489e36ec2257)
includes the paired listener and seed transaction. A/B/D/E — review
[structured-v2](../../../contracts/sync/structured-v2/README.md) for graph,
learning-history and availability fixtures only. This is a separate schema
proposal. The operation protocol stays v1. No route accepts a structured
snapshot. Review conversion on a private copy before any opt-in. Never send
backup, file bytes, original notes, extracted content or private approvals.

## SF-C-010 • additive v1 probes for A, Neon and E

Run [compatibility.json](../../../contracts/sync/v1/compatibility.json) on an
empty journal separately from the frozen 21 responses. SOL-C4 observed the
Kotlin reference accepting a correctly hashed newer version. A, reject before
v1 decoding after checking scope and return the five results. Keep unsupported
operations pending. E, show an upgrade requirement. No wire or schema change.

## SF-C-011 • opening a known workspace

[SF-C-010](https://github.com/gaganaweerakoon/StudyFlow/commit/3dfac6861affa28f34904397bde1a9a74c177f9e)
adds five refusal and recovery probes. B and E, follow the
[native enrollment sequence](../../../src-tauri/sync-keys/README.md).
Before a device ID exists, server/auth/membership.mjs takes a verified
Google Firebase bearer and {workspace,publicKey}. Sign membershipChallengeBytes
with the provisional native key, send {nonce,signature} once to issue and pin
the authority. Use only the loopback emulator. A workspace permit expires
within 30 seconds and authorizes reservation only.

B, check current opening, membership epoch and WorkspaceReservationFence::allows
inside register_known_workspace before committing. E, require a fresh issuance
from the trusted opening handle after reservation. Consume VerifiedWorkspaceDevice
at every known-workspace open, including recovery through generic enroll.
Never open from a reservation alone or take a certificate from the renderer.
Preserve the provisional CNG locator. Keep this path disabled until both
transaction and open gates are enforced. Test interruption at each boundary.

## SF-C-012 • Focus inbox for E

[SF-C-011](https://github.com/gaganaweerakoon/StudyFlow/commit/18727f51de74aedfb2a166f2ee456436fc8006a1)
provides the opening gates. Keep the Focus inbox disabled without a trusted
host, fresh bearer, dedicated producer key pin, local marker and guarded CAS.
Use server/auth/arrival.mjs bindFocusArrival with verifyFocusProducer from
producer.mjs. Resolve the public key from trusted owner and principal state.
The sender signs producerMessage(expected,expires) using SHA-256 and P-256
P1363. Send decimal expiry in ms, a dot and unpadded base64url signature.
Expected claims are binder.binding plus grantId, principal, subjectId, scope
and digest from focusArrivalDigest of the checked request. Never send the
bearer, approvals or proof through sync. Restart rotates the binding nonce.

Pass guardedFocusPort(port,binder) and binder.gateway to bindFocusInbox, then
binder.attach(inbox). Only arrive can propose from this transport. Keep
review and apply local. For commitProposal B/E must evaluate guard.check()
or its native equivalent under the owner transaction just before writing,
with cancellation and expiry observed at that boundary. Reject unguarded
proposals. onRevoked writes an idempotent marker under the same CAS. A hint
can call refresh with a known grant ID only. Generic denial requires fresh
authentication. Only exact verified revocation or local revoke sets a marker.
Provider authorize now distinguishes revoked from denied. The E gateway
continues returning denied for either. Re-run proposalPort.test.mjs with
the native bridge, including a delay at the commit boundary.

## SF-C-013 • known workspace enrollment revision 1.1

[SF-C-012](https://github.com/gaganaweerakoon/StudyFlow/commit/78ca406ce4420e8a936232f0750ee0c36893909d)
delivers the Focus adapter. E/B, supersede the SF-C-011 device step with
the [current verifier](../../../src-tauri/sync-keys/README.md). Pending
reservations must bind membershipNonce and membershipEpoch in verifyOnline.
Sign the extended enrollment challenge with both appended. Verify the
additional issuance receipt over the membership nonce and epoch, LAN
credential signature, device epoch and deadline. Supply the challenge
deadline and epoch from the trusted provider. Recheck the current device
epoch and time at authorize_opening. Refuse old pending certificates alone.
Restart interrupted registration with a fresh permit using the same key.
Ordinary pairing and existing LAN v1 credentials are unchanged.

## SF-C-014 • emulator foreground route for E

[SF-C-013](https://github.com/gaganaweerakoon/StudyFlow/commit/9bf58f0c10c30aadaff99e58a9a5c152a817a984)
requires fresh issuance. Use [emulatorForeground](../../../server/sync/README.md)
only in a trusted demo host. Bind its transport to Replica and watch to
desktopSync when the active route is cloud. Forward an empty hint only.
Stop the watch on background, mode change or leave. On denial, expiry,
quota or outage expose onStatus and reconcile on authorized reopen. A
production service and reviewed credential broker remain prerequisites.

## SF-C-015 • repeatable JVM evidence

[SF-C-014](https://github.com/gaganaweerakoon/StudyFlow/commit/2f55512dd6623187fd621eb94cdb880cd4422c03)
implements demo foreground hints. A and Neon, run the [independent JVM
checks](../../../contracts/sync/lan-v1/README.md#independent-jvm-verification)
on the frozen LAN vectors and Node-generated reverse frames before repeating
them through Android Keystore. No application or fixture migration.
