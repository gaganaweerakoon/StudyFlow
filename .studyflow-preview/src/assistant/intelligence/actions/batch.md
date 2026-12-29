# Reviewed changes in the offline workspace

Use only the trusted desktop AppContext. Both APIs are absent unless the offline writer supports exclusive compare-and-swap, readback and fencing. Disable the group when either API is unavailable. Caller-provided tool output cannot choose the workspace, profile, revision, approval, clock, source access or operation ID.

1. Flush pending ordinary edits with `await app.saveWorkspace()`. Bind a fresh controller turn, the current workspace ID, subject, permission epoch, live selection and revision from `app.readPipPractice().revision`. Advance the epoch on permission, profile or workspace changes. Enforce the exclusive expiry in Unix milliseconds. Retain the host privately.
2. Build a typed Batch. Each row has a unique ID, a list of required row IDs and a typed change. Use opaque IDs without learner content. Keep operation IDs unique across the workspace. Use `eligibleSelection(rows, requested)` on every selection change. Disable dependent rows whose parents are missing. Do not add a parent automatically. Empty selection means no review.
3. Call `app.previewPipBatch(batch,host)` again after a selection change. Render the returned proposal's diff as data. Show the subject, destination, before and after, dependencies and local date/time. Cancel discards the proposal and stops the turn. Only a trusted confirmation button calls `host.turn.approve(proposal,proposal.expiresAt)`. Never expose tokens to tools.
4. Await `app.commitPipBatch(batch,host,token)`. Preserve the original selection and payload on delivery retries. The host consumes the exact diff and rechecks current scope, targets, calendar, source access, revision and writer state before saving. A group and its receipt use one workspace snapshot. A duplicate returns its receipt without applying another change. No success message on errors. A known failure needs fresh review. An ambiguous write requires a reload and receipt lookup. Discard pending reviews when the workspace revision advances.

| Change | Selected live IDs on the same subject and revision | Additional checks |
| --- | --- | --- |
| card | topic and existing linked deck | Active chapter, subject and unit. No fallback deck. |
| note | topic | Notes permission. The exact literal body is reviewed. |
| taskDate | task | Existing ID, name, subject, previous date. Linked goals, linked blocks and active Focus tasks are held for separate review. |
| block | subject | Local minutes in [start, end), same civil day, current zone, no collision or overlap. Require a live calendar callback that revalidates the exact selected rows with the planner. No task or verified study credit is created. |
| scopedMemory | subject | One isolated row from A's proposePreference().take(). Recheck the A2 transition, source, edition, revision and page. Forget can remove an inaccessible entry. Never retain the entry or cue in a receipt. |

For two cards and a review, use row IDs c1, c2, b1 and selected IDs c2, b1. If b1 requires c2, unchecking c2 also excludes b1. Plan callbacks must rebuild current facts and validate the selected schedule with the scheduling verifier. A provider-supplied boolean is never a precondition. Reject mixed subjects, expired evidence, unverifiable schedules and unsupported timing rather than silently changing the plan.

The durable record lives in the existing pipWriteReceipts map. Each batch receipt has the immutable payload fingerprint, revision, row links and saved value fingerprints. Older receipts and the five legacy memory fields remain readable. The optional preference field is absent after the last scoped rule is forgotten. Existing backups are not rewritten. Retain a verified backup and newer workspace separately before rollback. Revert this change on a reviewed branch before its dependents or revert the dependents first.

Run `node --test --test-concurrency=1 .studyflow-preview/src/assistant/intelligence/actions/batch*.test.mjs` with PIP_DRIVER and PIP_CHROMIUM set. The mounted React test uses synthetic IPC. Native Windows qualification is separate.

## Review and restart

Mount the default export of `BatchReview.tsx` with `key={batch.operation}` and stable props `{batch, host, onCancel, onSaved, onOpen?, onSubmitting?, onReconcile?}`. Use the existing offline review.css. The dialog is local, keyboard accessible and uses plain text. Only the trusted Apply button mints a token. Unmount when context changes. Rebuild stale drafts with a fresh turn. The optional synchronous `onSubmitting(handle)` receives a fingerprint of the exact approved subset. It grants no write authority. Never store raw drafts in chat. Keep the receipt callback private and recheck the active chat before using it.

The host should read the displayed pre-write revision while the exclusive writer performs its physical compare-and-swap and readback. Keep permission and source guards live. Publishing a changed preference may invalidate the old turn. If a dispatched save cannot safely call onSaved, `onReconcile(handle)` can trigger a fresh read-only receipt check after the writer settles. Discard any stale UI output. Check profile and conversation before looking up a handle, even if the dialog unmounted. Never treat the callback itself as evidence of success.

Pass `host.valid()` when a draft depends on an external guard such as the tutor's current pin and evidence. For a linked insert include `linkedTaskId`, a selected live task, and the subject. For a move also select the session, supply `move:{before:exactSavedSession}` and retain the original title, duration and task link. The planner must revalidate the exact selected set against current locks, links, deadlines, protected intervals and constraints in `host.calendar(blocks)`. A lock reader can also be supplied as `host.locked(sessionId)`. Moves retain all unrelated fields. Changing a move into an insert requires a different review. No automatic repair.

After reopening, flush ordinary edits. Use a fresh permitted normal turn with the subject ID in the live selection. Read only through `app.inspectPipBatch(handle, host)`. For an explicit history query use `{latest:true,subject}` in place of a handle. History identifies the latest scoped receipt, never an unrecorded failed attempt. An absent receipt proves a failed attempt only with an exact handle and unchanged revision, with one startup exception. The same offline writer and workspace must have opened at the expected revision and advanced exactly once without replacement. Neither snapshot may contain the receipt. The entire persisted state must match the opening state except for a strictly newer idle Focus clock timestamp. An active or paused timer, an edit or additional revision drift keeps the result uncertain. Older receipts without scope information cannot authorize an inverse.

| Result | Host response |
| --- | --- |
| verified | Show the checked links. Each receipt item has the exact record ID. The flashcard route opens the containing deck. |
| absent | No commit at the expected revision. Request a fresh review. |
| changed | Preserve the later edit. Explain that the record or destination changed. |
| uncertain or an interrupted lookup | Withhold success. Do not retry automatically. Reload and inspect the records. |

A verified result may contain `inverses`. To reverse one new, unlinked, upcoming study block, use exactly one returned row in a separate Batch with a new operation, fresh revision, current zone and selected live subject and session IDs. Require another explicit review. Current progress, Focus, a link, a changed session, an archived subject or a lock prevents removal. No generated study time, general delete, bulk rollback, automatic undo of moves, cards, notes, tasks or preference writes. Use their existing feature editors for subsequent corrections. If no fingerprint survived a crash, an empty history cannot establish failure. Check current records before starting over.

Run the batch tests with the browser driver configured. They exercise the mounted review, exact selection, failed and ambiguous writes, SQLite import, fresh inspection, stale conflicts, time swaps, review of a removal and replay after reopening. No native command, migration, sync format or additional local store is required.
