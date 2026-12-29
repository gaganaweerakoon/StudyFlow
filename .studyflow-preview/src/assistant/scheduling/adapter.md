# Offline catch-up adapter

Use a current controller turn. The planner never approves, writes, looks up unrestricted notes, dispatches a provider request or credits minutes. The host owns cancellation, conversation, revision, permission epoch, selection, clock and source checks.

## Chat

Call `readPlanner(turn, read, display)` from chat.ts. For user-facing text, provide a synchronous `display(kind, id)` that returns the authorized current task title or subject name, or undefined for an unavailable label. Internal IDs still identify the plan rows. The synchronous reader returns a fresh authorized Calendar or undefined. Use the local window and cutoff forms in Planner-example.json via fixtures.mjs as a synthetic example. Use ISO instants for now, inclusive local dates for day deadlines, local YYYY-MM-DDTHH:mm for precise cutoffs and half-open local minutes for slots. Supply learner-confirmed windows only. Never invent a recording duration, replay, deadline or availability.

Use workspaceRevision as the calendar revision. Include a live reference for each selected subject with id and subject equal to the subject ID, the current profile, and the same revision. Supply authorized fixed occupancy for day limits. Omit excluded history, preferences and evidence. Apply withProtectedHours to the checked subject preference hosts when enabled. Supply only permitted work and reference blocks. Remove stale results and stop the turn when the context changes.

For the shared example "Plan without practice" yields kind plan, intent pause, 480 minutes and three recordings. Render message as text. Missing windows yield clarify. Unrelated requests return unhandled. Exclusions, revocation and stale references return denied. Never treat a chat result as a durable draft.

For the chat context panel, mount `<CatchUp onCalendar={setCalendar} />` with a stable callback, for example the setter from `useState<Calendar>()`. Keep the component mounted while using the comparison. It supplies a local snapshot only after comparison and includes current replay confirmations. Clear on `undefined` (inputs changed, access revoked, plan closed or unmounted). Check the current minute, scope, permission and revision before use. This snapshot is for `readPlanner` only and never authorizes a write or an outbound request.

## Reviewed task blocks

Flush ordinary saves, then bind a fresh normal local turn. Rebuild readCalendar from the current AppContext and replace its epoch revision with String(app.companionRevision()). Do not continue on a missing revision or a changed preview. Use pip.learningScope for both profile and workspace. Select one subject and the exact task and session live references. Use a fresh operation for each selection.

Call planBatch(turn, readLive, Date.now, currentWorkspaceId). Use a pure live identity reader for currentWorkspaceId. Bind the turn to the displayed snapshot and guard the current numeric revision in readLive up to the exclusive write. The writer counter advances before the new UI snapshot appears. Capture the selected fingerprint with onSubmitting, then use onReconcile or onSaved and a fresh read-only turn with inspectPipBatch to verify the exact receipt after publication. The reader must return fresh calendar, workspace, profile, conversation, numeric revision, selected task IDs, mode, authorized tasks, saved sessions and existing blocks with exact session IDs if any. An earlier preview is only a comparison reference. Only a verified one-off link counts as a saved block. Never turn a move into an insert. Reject duplicate identities, partial prerequisite sets and unverifiable selections. A move carries the exact saved session in move.before. It keeps its link, identity, title and duration. After a verified save, compare again to include the new occupancy and revision. Keep the review unavailable if the current workspace cannot support verified writes.

## Mixed card and tutor review

Example for a selected Chemistry topic, two independent card drafts and a 25-minute review. Read only authorized live D suggestions. Rebuild on every validation. Include the trusted subject, topic and deck IDs in the live selection. Here the learner selected the second card and the review. The first card is absent from the review. Keep the source guard on the complete operation, including single-card selections.

```ts
const readCurrent = () => {
  turn.check()
  if (!tutor.valid(tutorHost, draft)) throw Error('Refresh the tutor evidence.')
  const calendar = readAuthorizedCalendar()
  const task = draft.work // D, kind review, 25 min, bound to the current attempt and practice revision
  if (!task || calendar.noPractice) throw Error('Review unavailable.')
  return {
    calendar: { ...calendar, work: [...calendar.work, task] },
    selected: [task.id], mode: 'earliest' as const,
    profile, workspace, conversation, revision: currentRevision()
  }
}
const review = tutorBlock(turn, readCurrent, 'Rates review')
const rows = [
  { id: 'card2', requires: [], change: checkedSecondCard },
  { id: 'review', requires: [], change: review.block }
]
const batch = { ...currentBatchScope(), rows, selected: ['card2', 'review'] }
const host = { ...trustedHost, turn, calendar: review.calendar,
  valid: () => tutor.valid(tutorHost, draft) }
```

With a free 18:00–19:00 window and no other work, the returned block is 18:00–18:25. Pass batch and host to B's trusted review UI. Check the current subject, source and D evidence on each render, retry and commit. Invalidate on a dispute, revision advance, no-practice change or source loss. Recreate the review after any selection change. Reopen only from a verified receipt. An accepted upcoming block remains uncompleted.

Run all planner tests from the repository root with Node 24 and locked preview dependencies.

```sh
node --test --test-concurrency=1 .studyflow-preview/src/assistant/scheduling/*.test.mjs
```
