# Pip turn contracts (P01)

The desktop module lives in `.studyflow-preview/src/assistant/intelligence/contracts/index.ts`.
These are in-memory boundaries. This change registers no transport, writer or storage key.

## Trusted inputs

P04 builds the authoritative Request from pipScope, current workspace revision, explicit
turn choices and permittedSources after review. Deny missing identity. Generate a fresh
turn ID and advance epoch on permission, selection or profile changes. Abort the old
signal even when switching back. Use Unix milliseconds and exclusive deadlines.
Local transport forbids external calls. Reviewed remote still needs outbound review
for the actual payload. Temporary retention forbids persistence, including history,
summaries and checkpoints.

Call bindTurn(candidate, host) on decoded JSON. Host.current must independently
rebuild the authorized request in selection order, excluding revoked sources and
derived data. Never use a candidate or a model response as current. Host.page resolves
only an authorized immutable extraction by profile, id, revision, extraction version
and zero-based pageIndex. Return undefined on deletion or ambiguity. Printed labels
are display only. Offsets are half-open UTF-8 bytes of the original unnormalized page.
P05 retains crop geometry separately. A suggestion enters selection only after
authorization. Preferences use the five existing studyPreferences fields. Live rows
identify exact subject records. Neither channel is document evidence.

Keep the binding private. Run check before each dispatch, retry and commit. Parse
results with that same binding's parseDecision. Treat TypeError as a hard stop,
discard stale drafts and show a local error. Never retry with wider permissions.
An answer references indices into the frozen documents array for each claim.
This checks structure only. Verify entailment and typed quantities separately.
Use hold with a named missing premise when evidence is insufficient.

## Review

A review decision is an inert draft against one selected live revision. The host
must validate the proposed operation with its feature adapter, apply reviewPolicy
and display the exact selected diff. Bind the operation ID to that immutable change.
Only explicit confirmation in trusted UI calls approve with that proposal and a
deadline no later than the proposal deadline. Never expose approve as a tool.
Consume the original opaque object once on the same binding. Execute only the
returned snapshot, never a separately supplied payload. A serialized copy cannot
authorize anything. P10 must still atomically check target versions and operation
idempotency and persist a durable receipt. Never execute diff text as instructions.

## Verification from repository root

```sh
d=.studyflow-preview/src/assistant/intelligence/contracts
node --test "$d/contracts.test.mjs"
.studyflow-preview/node_modules/.bin/tsc --strict --target es2022 --noEmit --skipLibCheck "$d/index.ts"
```

Use Node 24 and the locked preview dependencies. The preview project follows its
entry point imports, so run the standalone compiler check until P04 imports this module.
