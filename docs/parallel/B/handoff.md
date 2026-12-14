# Identity and storage · B
Base e97693c938136cdca7697f37d00dd7102d165b2a. SF-M0-001 reproduced offline. Release blocked for shared devices.

- D must check Sessions.authorize immediately before Calendar dispatch and Sessions.check before applying responses. Never select a queue by activeAccountSub alone. Keep A's queue on disk while B is active.
- E must use Sessions.leave before switching stores, cancel native jobs, pairing and alarms, clear widgets, search, clipboard previews and Pip, flush and close. On failure keep the recovery lock. The legacy interlock in the two login handlers blocks a different subject, but is local and cannot authenticate a user. Retire it only when the shell mounts verified per-owner stores. Existing cached sign-ins need migration.
- C and A should mirror src/account/session.ts and isolation.test.ts. Google subject is distinct from project, UID, workspace, device and local generation. Return SYNC-01 examples for the atomic port.
- Run node --import tsx --test src/account/*.test.ts src/integrations/googleCalendar/nativeCalendarSync.test.ts on Node 24. Expect one synthetic A effect, zero B effects under A. Repeat in installed Windows before closing A01. No live Calendar writes.

## M1 storage
[SF-M0-001](https://github.com/gaganaweerakoon/StudyFlow/compare/e97693c...2fe99d2f4a6302def136004b156d6fd71ef798d3) · no CI runs on first check.

C/E use studyflow_storage::account::Repository from a native verified session only. Pass a private directory and immutable Owner. Use commit with expected 0 for insert, opaque operation ID and namespaced entity ID. Pass projected envelope only for eligible records. Read pending in order. Acknowledge the exact receipt after both local and remote work succeed. Replays return the original receipt. Keep cursor streams ordered. Never supply a full snapshot as an envelope. Default shell remains v1 until migration. A can mirror the Rust fixture owner_atomic_replay.
C can CAS the whole private replica state under one entity key (journal, route cursors, outbox and review queue in value). Keep the envelope empty for this use. Hold the original Repository handle for its lifetime. Call invalidate on switch. The persisted epoch is checked inside both commit and acknowledge. Never reopen a handle on behalf of a delayed callback.
