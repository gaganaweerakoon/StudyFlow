# Structured records candidate

This experimental contract is disabled by default. Its marker is
`studyflow.structured`, schema version 2. SYNC-01 v1 continues to use the
existing operation envelope and fixtures. The candidate has no app, network,
Firestore, backup or pairing entry point.

Run on Node 24 from the repository root.

```sh
node --test contracts/sync/structured-v2/validate.test.mjs src/sync/protocol.test.mjs
```

The fixture in `vectors.json` is synthetic and portable. It supplies a
verified test owner, an exact clock, examples of every record type, expected
task dependencies, local availability and negative field and reference cases.

## Compatibility

- Validate a bounded decoded candidate with `validateCandidate`. Supply
  `{project,uid,workspace}` from the current verified owner and the feature
  decision separately. A missing or false opt-in returns `disabled`.
  Unknown versions return `version`. Keep the source private and available
  for review in either case. A verified importer must cap bytes before decoding
  and reject duplicate JSON keys.
- IDs use the v1 ASCII grammar. Each candidate has one owner and one entity ID
  namespace. A dependency resolves by type and ID in that owner. The bounded
  validation reference permits 256 active rows, 512 retired IDs and 128 KiB of
  UTF-8 JSON. `validateTransition` checks the previous trusted candidate and
  reserves removed IDs. Persistence would need a separate atomic owner fence
  and transport negotiation.
- Keep v1 clients on v1 and preserve newly introduced facts outside their
  projection. Exchange no v2 records until both endpoints support the reviewed
  schema and owner binding. Leave unsupported optional local fields in private
  storage. Windows and Android parity for this candidate remains unverified.

## Record boundaries

| Data | Candidate behavior |
| --- | --- |
| Study graph | Subjects, units, chapters, tasks, subtasks, goals and milestones have stable IDs. Linked milestone completion derives from the task. Use `previewTaskRemoval` before an explicit detach and retire operation. Keep a previously linked plan when deleting its task. |
| Planned and actual study | Plans retain local date, wall time, capture zone, duration and exact task link. Daily and weekly series have bounded rules, explicit exceptions and an immutable original date per occurrence. Removed occurrences reserve their identity. Focus facts retain absolute UTC instants, zone and ordered breaks. |
| Derived data | Task completion, accepted Focus intervals, manual milestone completion and review events are facts. Goal progress, retention, schedules derived from reviews, totals, forecasts, chart rows and streaks are local calculations. |
| Learning | Exam and deck links use stable syllabus references. Question versions retain text and structured options. The answer version records the key for that exact question version. An attempt retains both IDs, the selected option IDs or bounded reviewed short text and the mark awarded at the time. Attempts and review events remain immutable. |
| Local resources | `resourceRef` contains a stable ID, kind, owner-scoped subject and optional syllabus reference. `localResourceAvailability` uses the current owner's readable local IDs. A different device can report a different state for the same reference. |

Permitted text is bounded, single-line study content. Preserve Unicode
including legitimate joiners used in Sinhala. Review educational text before
any future projection. The shape excludes rich fields, URLs, arbitrary bytes,
paths, note bodies, PDFs, attachments, OCR, ink, chat, prompts, credentials,
keys, settings and caches. Validation failures return only a status. Approved
plain text fields still require content review.

DATA-06 would require a separate reviewed opt-in with conflict preservation
for both text versions, size limits, hashes and verified resumable transfers.
File bytes would stay outside Firestore and lightweight backups. Cost and
retention would need review before activation. This candidate carries only
resource references.

For a single task retirement, an owner-fenced reviewer must retain the exact
private snapshot, task ID, and links from previewTaskRemoval. Call
prepareTaskRemoval with that reviewedSnapshot, taskId, links and confirmed
decision. Compare-and-swap on its original storage revision. It detaches
existing plans and historical intervals, retains the milestone completion
fact and retires only that task and its subtasks. Submit unrelated edits
separately. Never replicate this approval or a local registry.
