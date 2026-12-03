# Native Notes candidate (not wired into StudyFlow)

This library module and its integration fixture are available only when the
explicit Cargo feature `native-note-candidate` is selected. That opt-in also
selects the existing lockfile SHA-256 package and serde_json float round-trip
parsing for the candidate verification. The default build selects neither
through this crate; no previously resolved package version changed. No existing workspace migration, renderer/app routing,
Tauri command, or default behavior calls it. Use it only with a **new test
database**. Creating the candidate rejects existing paths (including legacy
workspaces). Candidate reopen checks an application ID and schema version; the
shipping storage reader rejects the candidate's version rather than offering an
unguarded writer into it.

## Contract

- Load the workspace scope, persisted generation, revision, and pending operation
  from one read transaction. Require the same native scope/generation at
  dispatch. Chapter placement is by validated live stable IDs, not labels:
  subject, real unit, chapter parent, valid row titles, no duplicate IDs,
  nothing archived in the selected path.
- A single `BEGIN IMMEDIATE` transaction reads the raw baseline and checks
  scope, revision, content bounds, hierarchy, and that the workspace can be
  re-serialized exactly **before** mutating it. It inserts exactly one note
  with its stable operation ID and records a metadata-only receipt atomically
  with the new revision. A DB error rolls back both. Same attempt and bytes
  retry only reads the original result; a stale or changed payload cannot
  issue another write. The Rust draft keeps raw Markdown bytes, does not
  normalize line endings or Unicode, and trims only title edges.
- A successful `submit_new_note` is not a user-visible success. A separate
  connection reads the exact persisted note, expected revision, scope, live
  chapter parent, full snapshot SHA-256, note digest, and inverse-baseline
  SHA-256. Restart can do this without the original draft by using the
  pending operation from `load`. This storage-internal digest format does
  not claim Rust parity with the JavaScript canonical JSON helper.
- The persisted unacknowledged receipt blocks ordinary snapshot writes, every
  candidate replacement, and a different new Note mutation, including for
  another process that knows the new revision. The owner may acknowledge only
  after synchronously merging the verified note into its future ordinary-save
  snapshot and retaining other edits. The acknowledgement revalidates the
  receipt transactionally. Storage cannot itself attest a renderer merge.
  After a later revision this strict readback can no longer prove the earlier
  exact snapshot, so it fails without changing data.
- Replacement rotates generation in the same write transaction. Legacy readers
  and other generations cannot submit, acknowledge, or verify against the new
  workspace. No pending attempt is silently abandoned or bypassed. This
  primitive has no claim of cancellation after dispatch; an uncertain response
  must be reconciled before allowing other writes.

Run only the new disposable integration tests via:

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml -p studyflow-storage --features native-note-candidate --test native_note_insert
```

Before mounting, design and independently test the actual upgrade and all
writers (including already-open legacy handles). Route boot, exact/ordinary
writes, queued close flush, backup/restore/replace, and Pip through the common
authority; preserve dirty edits until the exact verified merge and acknowledgement.
A credential-free native Tauri acceptance test and owner-visible verified receipt
still need to exercise those routes. Reference JavaScript and SQL tests are not
a substitute for compiling and running this Rust suite.

## Disposable synthetic v1 upgrade/protection experiment

`native_note_candidate::v1_upgrade` is available through the same explicitly
disabled-by-default storage feature. Its API takes inline synthetic seed
documents, not a path to an existing database. It creates a v1 fixture and
copies it into an owned temporary active clone with SQLite `VACUUM INTO`.
A second, frozen read-only SQLite backup is retained in a separate temporary
subdirectory from the active clone file. Keep the returned backup token alive
to retain the copy; dropping the test token destroys it. This is only an
executable test harness, not an operator backup tool or fallback workspace.

The standalone backup is integrity-checked. Its frozen JSON manifest sidecar
covers exact name, revision, raw UTF-8 byte length, and SHA-256 for each
supported document. Both files are explicitly flushed before use; the backup
directory is also synced on Unix. This is not a platform-wide power-loss
guarantee for backups on a real Windows profile.
Inside `BEGIN IMMEDIATE` the active clone is checked again and compared to the
verified copy both byte-for-byte and by manifest, while a read transaction holds
the backup. Only the official initialized v1 table shape and the three known
names are accepted. Unresolved/malformed A04 journals, unknown namespaces,
missing workspace, invalid expected arrays, duplicate top-level fields, and
a Workspace that the v2 writer would not round-trip exactly all fail unchanged.
Assistant History and Usage need not serialize canonically: they are not
re-serialized during migration.

The transaction renames away the entire old SQL name `documents` before
installing the v2 lineage/Workspace/receipt tables. It moves the precise
Workspace bytes and revision into the new active row; other supported
document rows remain in `candidate_v1_ancillary` with their original bytes
and revision and are not offered a writable fallback. The inverse raw manifest
is verified, and the header advances in the same transaction. Consequently an
already-open old handle on the **same** fixture file cannot write even when
given the actual current revision, not merely because a fresh open rejects the
new header. The active v2 candidate remains separate from the retained backup.

The existing opt-in integration binary runs migration cases for complete raw
retention, stale revision or same-revision raw byte drift, malformed or pending
legacy state, backup tamper/foreign target, same-file legacy write rejection,
SQLite lock/rollback, and restart into a verified native note write. This slice
does **not** migrate application data, expose new assistant document writers,
modify production boot/UI/close/restore, or prove real installed Windows
upgrade flows. A later stage must establish real backups, whole-app writer
admission, and Windows/WebView migration acceptance before production enablement.

### Version-1 raw head and ordinary CAS (fixture core only)

`read_fixture_wire_head` opens a fresh explicit v2 candidate connection and gets
lineage, exact SQLite `snapshotJson`, revision and pending operation together in
one transaction. Boot can discover the binding; subsequent reads may pass an
expected binding and reject a different generation. The renderer must decode the
actual returned JSON before computing its existing JS canonical digest. Native
raw-disk hashes are never returned as that digest.

The wire requires a 32-character lowercase hexadecimal workspace ID, positive
safe integer generation/revision, and a null pending ID or the native operation
ID grammar (16–96 ASCII alphanumeric/hyphen characters) with receipt baseline
exactly one revision before the observed head. Read and write JSON is
limited to 2 MiB UTF-8, depth 64 and 100,000 values, with no duplicate keys,
`__proto__`, non-scalar strings, negative zero, underflow to zero, or decimal
lexemes outside ±(2^53−1). Notes and subjects must be arrays. Oversized disk text
and pending IDs are bounded by SQLite before any Rust string allocation.

`save_fixture_wire_ordinary` accepts only the original queued binding and
revision. It fails closed on unverified pending receipts and invalid current
snapshots, and updates under the same lock as the existing candidate CAS.
It canonicalizes the input for the native exact-note baseline; therefore JSON
meaning must match independently read back, not source key order or formatting.
Its typed ACK includes the version, binding and new revision. A future fixture
IPC adapter must validate the ACK, then perform a fresh `readHead` and match the
JS digest, current binding/revision and empty pending fence before showing
success. The current renderer and Windows fixture are not connected to these
methods yet. No default feature, Tauri command, production startup or migration
change is made by this core-only slice.
