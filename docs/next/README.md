# Post-2.3.0 release board

[Assignments](../../AGENTS.md) · [#149](https://github.com/gaganaweerakoon/StudyFlow/issues/149) · [Verification](verification.md)

- [#150 Pip activity, privacy and attachment behavior](pip.md) · leosky-404
- [#151 Shared Pip chat and composer redesign](motion.md) · pricklyDev
- [#152 Detached Pip, capture, single instance and Windows notifications](window.md) · weerakoonchetheka-dot
- [#153 Focus recovery, Pomodoro defaults, clock layout and sound](bugs.md) · chakablast812
- #149 · Coordinator owns Achievements, shared infrastructure, integration and release checks.

## Independent integration contracts

- #150 produces activityFor(messageId) as ordered {id, label, state} entries. State is running, done, failed or stopped. #151 renders activity and sent attachments via #150's components/TurnDetails. Start with an empty list, then a running and a completed step. A missing file stays visible with an unavailable explanation.
- #151 exports AssistantChat with optional detached boolean (default false). #152 owns the host and passes detached, supplies the normal assistant context or bridges it, and controls activation. Until available use the existing chat in a test harness. Test a failed send with one file, reattach, then retry once. No settings in detached mode.
- #153 writes corrected records through existing history APIs. #149 reads the resulting totals. Replaying a correction must leave one record. Window notifications belong to #152, timer audio to #153.
- Check both src and .studyflow-preview/src. Existing status entries through 2.3.0 are historical. Use the current brief and issue for scope. Run the ownership tests and the checks relevant to your change in verification.md. Coordinator checks combined builds, visual regressions, accessible controls, recovery and data integrity before promotion.
