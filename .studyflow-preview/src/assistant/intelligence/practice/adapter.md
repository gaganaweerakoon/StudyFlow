# Offline rate tutor integration

Use one `createTutor()` from `./adapt` per active conversation. Import `tutorReply` from `./chat`. Clear the tutor on reset, sign-out, subject, workspace or permission changes. Rebuild the checked turn and live source readers before each dispatch or retry. The controls in Study Tools use the same exact solver and coaching projection.

## Example host and inputs

Use the trusted controller prompt. Pass the actual profile, current workspace revision, epoch, expiry and local transport. For the example below, the profile is `demo`, the workspace revision is `"7"`, and the matching turn selection has one pin and three distinct live targets.

```ts
const text = '2A → 3B at fixed volume. [A] falls from 0.80 to 0.20 mol/L in 4 s.';
const ref = {
  profile: 'demo', id: 'lab', revision: 'r2', pageIndex: 3, printedLabel: '3',
  extraction: '["pdf","studyflow-text-v1",null,null]', origin: 'pin',
  start: 0, end: new TextEncoder().encode(text).length,
} as const;
const selection = {
  documents: [ref], preferences: [],
  live: ['chem', 'topic', 'deck'].map(id =>
    ({id, profile: 'demo', subject: 'chem', revision: '7'})),
};
```

The real controller must independently supply the current selection and resolve the original unnormalized page. The host reads only the permitted pin, authorized practice ledger and linked decks. A file with no usable label keeps null. A crop needs its own extraction. Do not infer approval from source text.

```ts
const tutor = createTutor();
const host = {
  turn, subject: 'chem', topic: 'topic',
  read: readCurrentPin, // {ref, text} or undefined after exclusion
  practice: () => app.readPipPractice?.().ledger,
  decks: readSelectedDecks, // [{id:'deck',subjectId:'chem',syllabusLinks:{topicIds:['topic']}}]
};
const answer = tutorReply(tutor, host);
```

An undefined answer leaves the ordinary route unchanged. A held result has no verified total. Render text as plain text, link ref to the original passage and keep the exact submission separate. Use host-confirmed `submission` and optional `key` pairs with value, unit and confirmed for each criterion. Never turn chat text into a confirmation. Pass `fresh: true` only for a new generated problem and preserve assistance across descendants. A challenge suppresses the current result and invalidates drafts. Use the trusted Study Tools review to persist a challenge or correction. There is no automatic approval or remote fallback.

## Review handoff

For “Draft two cards and a 25-minute practice review”, a cards response includes two independent `BatchRow` values, an optional `work` item for C, the source ref and practice revision. Keep the original response in the trusted host. Copies cannot pass `tutor.valid(host, answer)`. Clear the displayed preview on failure. Validate again before rendering, review, approval and commit, including on retry. Bind the host's current selection and permissions so that exclusion during an asynchronous save also fails the controller check.

1. Give C the work item alongside current constraints. Use an actual feasible block and validate it against live occupancy. A duration alone gives no permission to schedule.
2. Give B the two card rows and a separate verified block row with ID `review` and no prerequisites. To select the second card and the review only, set `selected` to `['rate-card-1','review']`. Rebuild the exact preview on every selection change. Only the trusted UI obtains a token and calls the batch host. Keep stable operation and row IDs for a delivery retry.
3. Missing deck or ambiguous destination requires a new selection. Temporary chats cannot use durable practice or propose changes. Expired permissions, a different topic, a changed ledger or missing evidence invalidate the draft. Discard stale excerpts instead of carrying them to another turn.

Call `tutor.read(host, {kind:'coach'})` for counts and the current step. A single miss offers a retry. At least two consecutive independent misses on that same criterion offer review. Disputed, held and hinted descendants are excluded. A correction replaces the active judgment for projection while preserving its history. Dismiss the current suggestion with `tutor.dismiss(suggestion)`. No new durable state is created.

## Verification

From the repository root use Node 24 and locked dependencies.

```sh
node --test --test-concurrency=1 .studyflow-preview/src/assistant/intelligence/practice/*.test.mjs
npm run check --prefix .studyflow-preview
```

The adapter tests use synthetic controller turns, the actual calendar solver, batch review code and an in-memory snapshot writer. Native restart and the integrated A3 chat must be verified separately.
