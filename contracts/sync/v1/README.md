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
