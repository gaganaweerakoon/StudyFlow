# SYNC-01 v1 pilot

Windows and Kotlin consume pilot.json unchanged. Start with an empty ownerA/pilot1
journal. Resolve each step by operation key. Principal is separately verified
test context, never a field to trust from the envelope. LoseReply discards the
response after commit. Compare every result and final state. Focus spans midnight
in Colombo with 10 and 15 credited minutes. A duplicate returns its original
receipt even after deletion. Denials disclose no record content.

Use UTF-8 compact JSON with recursively sorted ASCII property names, literal
Unicode, JSON.stringify string escapes, no normalization, safe integers and
ordered arrays. Hash the entire envelope except payloadDigest with SHA-256,
lowercase hex. Disallow duplicate keys at encoding. Timestamps are UTC ISO
milliseconds. One ID namespace per workspace for entities, another for operations.
Sequence starts at 1 per workspace, revision at 1 per entity. Each accepted
append is a receipt and change together. Never compact this pilot journal.
Rebaseline if a base is missing. A client timestamp has no conflict authority.

Create supplies every field in the example. Edit supplies a nonempty subset.
Deletion has empty fields and retains history. Detach links explicitly after
review. Concurrent edits may merge only with known disjoint intervening fields.
On conflict preserve both locally. Keep other drops the proposal after review.
Keep mine sends a fresh ID against the reviewed revision. A tombstone needs
manual recovery to a new entity. Preserve unrecognized local metadata outside
the v1 projection. Never forward arbitrary extension maps. Pause newer required
versions. See src/sync/protocol.ts for exact projection and limits.

## Clarifications for v1 consumers (SF-C-003)

No migration or wire key changes. Keep pilot.json unchanged. Replay the
additional manual-focus.json after just the subject operation on a fresh
journal. An approved assistant-entered historical interval is manual on
the wire. Preserve pip locally. Never send the request, grant, review,
credentials, source actor or assistant transcript. Timer capture requires
positive evidence, never infer it from pc or phone.

Check a newer protocolVersion before interpreting fields. Preserve the
uninterpreted local draft and pause. Each seriesId and originalDate pair
is reserved by one entity, even after removal. Use link for duplicate keys
or exception references outside that series. Keep unknown local metadata
beside the projection. Never serialize a complete study snapshot.

Validation revision 1.0.1 accepts Etc/UTC as UTC and enforces D's single
ordinary block per linked task. Never attach a task to a series. Before
adopting these checks scan existing data for ambiguous links and pause for
review, preserving both records. A local undo of cancellation returns
local-review with the restored private draft, no outgoing operation. Never
resurrect a tombstoned ID automatically.

### Compatibility supplement 1.0.1

Start a separate empty journal for compatibility.json. Check verified scope first.
The first two operations have a newer required version and valid digests.
Pause the affected route without consuming a sequence or dropping pending data.
The harness then submits independent probes to the authority. A foreign owner
gets denied, an unknown v1 field is invalid, and the original v1 subject still
receives sequence 1. Keep opaque optional metadata in local storage outside the
wire allowlist. Do not downgrade a future operation. Resume after a compatible
reader is installed. No migration, change to pilot.json or v2 activation.
