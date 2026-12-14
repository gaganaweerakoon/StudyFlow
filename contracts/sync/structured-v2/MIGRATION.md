# Conversion and recovery notes

This candidate is a validation reference. Conversion requires a verified
private checkpoint, an original owner binding and explicit review. The
existing store and SYNC-01 v1 routes remain active independently of these
fixtures.

1. Close writers, take a restorable checkpoint and inventory the database,
   file references, unknown fields and source revision. Establish ownership
   from the verified B session and the prior private binding.
2. Convert a copy into a separate shadow store. Preserve entity IDs and
   use an explicit migration key map when local ID namespaces collide. Check
   chapter-to-unit, task-to-chapter and all other links under the same owner.
   Accept only reviewed structured values. Keep unsupported originals and
   ambiguous rows in private review, including local note and file references.
3. Map D's plans from the recorded local date, precise wall minutes and
   capture zone. Retain the recurrence template and the original occurrence
   date key across edits and removals. Preserve deviations as explicit
   exceptions. Route fractional minutes, ambiguous wall time, unknown zones
   and unsupported series rules to private review. Review Focus adjustments
   with D. Preserve legacy duration totals and their uncertainty locally
   when exact start, end or breaks are unavailable.
4. Map accepted task completion and manual milestone facts. A linked
   milestone derives completion from the authoritative task. Recalculate
   goal progress and retention. Preserve daily review counts privately when
   the source provides no individual review events. Keep legacy exam scope
   text private until it resolves to verified syllabus IDs.
5. Keep each historical question, marking key, submitted response and mark
   together. Convert E's historical question and answer copies only when the
   exact versions can be reconstructed. A matching title or today's answer
   key cannot fill a missing historical version. Preserve unresolved
   assessments privately for review. Resolve resource availability from
   the verified local registry of readable files or notes.
6. Verify source counts, links, tombstones, versions and canaries. Reopen
   the shadow copy twice, compare the portable fixtures on Windows and
   Android and test rollback. Keep replication disabled until schema
   negotiation, authorization, append/deletion semantics and route-specific
   redaction have been reviewed and verified.

On interruption, retain the original checkpoint and unapplied drafts.
If a future activation is rolled back, export later edits under their original
owner before reopening the old copy. Keep later question versions, removals
and review events available for explicit reconciliation.
