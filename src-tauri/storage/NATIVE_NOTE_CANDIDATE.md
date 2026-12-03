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
