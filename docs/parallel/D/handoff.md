# Desktop study workflows • Dev D • PRD 1.0

## Local operations v1 — A07 and A09

Use src/study/parity.json and src/utils/studyOperations.test.ts. Run node --import tsx --test src/utils/studyOperations.test.ts. Result SHAs follow in the next update or final review.

- E — call applyStudy from src/study/operations.ts inside B's verified transaction after exact approval. Use createTask for quick capture, schedule for placement, imports and micro-reviews, move for drag, editor and approved Pip. Pass block ID plus taskId where linked. Re-read before reporting success. complete/reopen affect task status and exact goal links only. affectedBlocks previews materialized future/series edits. Map original keys and removed tombstones from legacy recurrence, extend the template for unmaterialized dates and invalidate receipt.invalidate alarms. Preserve alarms, zone and exception keys on save.
- B — provide verified project/ownerUid/workspaceId, current generation, per-owner snapshot revision and atomic compare and swap for next, receipt, reminder work, Calendar projection and C outbox. prepared is a candidate only. Discard on failure. Do not switch live stores. Send verified grant binding independently of cached user preferences.
- C — local baseRevision is a snapshot precondition. Map entity revisions separately in SYNC-01. Keep local receipt.request private (exact JSON replay key, may include private fields). Only allowlisted fields may cross devices. Reuse operationId, replay once, conflict on changed content, suppress remote echo. Preserve both conflicting drafts. No derived credits or charts.
- A/Neon — create T1 Physics and T2 Maths, schedule only T2 as B2, move at revision 3 to 19:00, complete/reopen T2. M2 changes false → true → false, G2 0 → 1 → 0. S1 original 24 Dec moves to 25 Dec, 7 Jan stays removed. H1 in Colombo spans New Year, 10 + 15 = 25 minutes, removing break gives 30, cancellation 0, undo 30. Use absolute half-open intervals. record/correct/cancel/undo append evidence, never Planner rows. Derive awards from current facts keyed by H1.

All 17 items remain open until respective integration and target tests pass. No live pilot or installer requested.

## Windows publisher • SF-D-002 • A01/A08

[SF-D-001](https://github.com/gaganaweerakoon/StudyFlow/compare/b8ccc46...f19f5b745f6424dc20e6d2d3786dea1bc288c597) verified on main, source checks passed.

B and E — initialize newPublisherQueue only for a new verified owner. Never label an old queue as the next user's. Mount PublisherContext with platform windows, Sessions instance, exact Session handle and verified Calendar Grant. Pass that same publisher to enqueueOrdinaryBlockMutation inside the atomic save. Revalidate even after offline login, remount for each generation and invalidate native work on leave. Legacy unbound queue helpers remain for B's SF-M0-001 negative control. Their output is never dispatchable. Migrate only after review and fresh consent. Never enable the independent browser publisher for this workspace.

Run node --import tsx --test src/account/*.test.ts src/integrations/googleCalendar/nativeCalendarSync.test.ts. A sends once, offline moves 12 → 16 coalesce. Leave during response, B has no authority even with matching subject and workspace, new A reconciles the known ID once. Need E's native registration and B's verified grant and target owner checks for withdrawal. previewWithdrawal is read-only. Require separate explicit confirmation, re-read matching markers, target and ETag, conditional remove and local suppression receipt. Recurrence, exams, import and live pilot remain disabled. Never run an installer for this check.

## SF-D-003 • History and Analytics

[SF-D-002](https://github.com/gaganaweerakoon/StudyFlow/compare/4aff9eb...a5705bcfcab0f8b05ae27166790f8145966c7542) verified on main, source checks passed.

A, E — reconciled c5bb5ae. Keep E's projectHistory(row, taskTitle) with full interval evidence on load. studyChart(...,{zone,creditCompletedBlocks:false}) gives unrounded hours. C F1 = 600/900 seconds in Colombo, 1500 on Dec 12 in UTC. Timed work uses activeIntervals and focusCredits. Preserve unknown legacy placement. Browser acceptance uses tests/analytics-duration/overnight.cjs with the existing Vite fixture origin. No inferred pause times. Pip maps to manual on the wire. Timer captures need actual pause evidence in the shared save handler.

E — mount CalendarZoneContext with persisted {zone,setZone} from verified workspace. Default device zone, Analytics preview local to that screen until wired. Keep wall-time Planner data in the selected calendar zone. Route initial and changed hashes matching #focus/history/{entityId} to Focus after unlocking the correct workspace. FocusTimerView opens Recent, scrolls and marks only the matching ID. Clear hash on leave. The fixture exercises the mounted destination after reopening, not App shell routing.

## SF-D-004 • Planner

[SF-D-003](https://github.com/gaganaweerakoon/StudyFlow/compare/c1de67e...c3717cdf338cc551b859fadd9e96fe6e821fe008) verified, [source checks](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/49237912319). Last full suite at f77ae62, 23 affected integration checks at bd175e6 plus B portable update. The result base is c1de67e.

E — use validPlannerSlot({date,startHour,durationHours,zone}) for every caller, including import, Pip and micro-review. PlannerView checks drag and editor baselines and uses a reviewed 28-day preview for whole-template edits. Legacy template future scope needs versioned template persistence. Do not mint replacement IDs for moved exceptions. The v1 retime action handles materialized dates only. Keep review fingerprints private.
