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
