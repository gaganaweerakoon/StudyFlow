# Pip missed lesson recovery

Developer B · offline Windows only · base `c596fe6078026fe76c5d661b6a586425209ee9f1`.

## Install and verify

Use Node 24. Run the focused tests from the repository root. The remaining commands belong in a fresh disposable checkout with frontend dependencies installed.

```sh
node --test offline/features/recovery/recovery.test.mjs
export STUDYFLOW_DISPOSABLE=1
node offline/prepare.mjs
node offline/features/recovery/apply.mjs
node offline/pip-check.mjs
npm run build
python offline/features/recovery/smoke.py
```

PowerShell can set `$env:STUDYFLOW_DISPOSABLE='1'`. The optional smoke test needs Python Playwright and its Chromium browser or a path in `CHROMIUM`. It serves dist on loopback, supplies synthetic in-memory Tauri responses and exercises both UI entry points, confirmation, undo, task identity and zero chat invocations. Native persistence, import and Windows packaging require separate verification. Keep the workflow's usual Bun dependency installation when integrating.

## Prepared code insertion points

The installer checks the prepared importer, desktop host and Pip UI first. It requires exactly one occurrence of every anchor, reads every source before writing, and refuses an existing destination. It copies only the four runtime modules into `src/assistant/recovery/`. Discard the disposable copy to uninstall. Shared files in the signed-in source tree are untouched.

| File | Anchors and edits |
| --- | --- |
| `src/App.tsx` | Import before the StudyFlowShell declaration and mount one dialog after QuickModals so events also work outside chat. |
| `src/assistant/AssistantChat.tsx` | Import before the AssistantChat export and add a non-submit button inside pip-composer-inner. No prompt or provider dispatch. |
| `src/context/AppContext.tsx` | At the declaration and implementation of hasPendingCalendarWrites expose a separate recoveryPending guard using the existing subject, goal, task and Focus write counters. |
| `src/context/AppContext.tsx` | Extend the title/location/alarms Pick in addPlannerTaskSession with optional notes. At the task.description fallback accept the replay marker on the same linked insertion. Other callers keep their existing default. |

Astra can install this module immediately after preparation, independently of A, C and D. Other transformations touching these same anchors should preserve their unique spelling. Run preparation once.

## Demo

1. Open AI Assistant, choose **Recover a missed lesson**, and select a past unfinished study block. A past upcoming row needs explicit confirmation that it was missed. Completed lessons are excluded.
2. Confirm the kind if unknown. Verify replay access, whole length, prerequisites and any expiry. A saved resource link alone never verifies access. Choose **Preview times**. Expand rejected dates and inspect the end and wrap-up times. Closing the preview makes no write.
3. Confirm one exact slot. A recording moves under its existing ID. A live class stays in place with one new replay. Check Planner, including the linked task and unchanged milestone dates. Use **Undo last recovery** in the dialog. Repeat with a newer planner edit before undo to see the refusal.
4. D can dispatch the following from any view. Fall back to Planner if dispatch returns true. Missing, ambiguous, ineligible and noncancelable requests remain unhandled. The event can only open the dialog.

```js
const unhandled = window.dispatchEvent(new CustomEvent('studyflow:pip-recover', {
  cancelable: true, detail: { sessionId }
}))
```

## Scheduling and evidence

- Calendar civil time comes from preferences.calendarZone with Asia/Colombo fallback. Search starts at the next usable quarter-hour, covers up to 90 calendar dates, prefers a different date for choice two and falls back to another start that day. A recording retains at least its reserved duration. Round up to fit the whole verified recording.
- Use the app's agenda and occupancy readers on each date and its predecessor for recurring exceptions and overnight blocks. Keep all fixed blocks, including live classes ending at 21:30. Allow study from 05:00, finish by 21:00, reserve 30 minutes empty, and protect free time and sleep even without explicit rows. No helper sessions are written. Count at most two subjects and two recordings, reduced to one recording on planned or attended live days.
- StudySession lacks dedicated replay fields. Recognize live labels, recording/replay labels, original lesson and recording reservation notes. Other study rows occupy time and count toward subjects. Identify unknown source types manually. A manually classified recording gets a lesson-type line. A new replay carries `Replay of: <session ID>` in notes. Deduplication checks explicit source/replay IDs, linked task IDs and same-subject original lesson codes, never title equality. An imported task's `Source calendar event ID` without a matching immutable link stays preview-only.
- Use line-based metadata in session notes and linked task descriptions. Supported examples include `Original lesson: U02`, `Original class date: YYYY-MM-DD`, `Recording duration: H:MM:SS`, `Chapter ID: ch2`, `Prerequisites: session-id, chapter-id`, and `Verified expiry: YYYY-MM-DD HH:mm`. Explicit chapter prerequisites require completed topics. Order known chapters, numbered lessons, ISO original dates, then identifiable lessons by planner time. A deferred lesson or unresolved prerequisite blocks scheduling. Free-form text and unrecorded dependencies need user verification. Date-only deadlines are inclusive. An entered expiry is saved on the recording. Goal deadlines bound the search.
- Apply rechecks the selected slot, calendar, workspace epoch, pending writes, links and Focus synchronously. Previews expire after ten minutes. A slot past a task or milestone date and recurring sources stay preview-only. No linked date change is attempted with separate writes. Use updateSession, addSession or beginPlannerTaskPlacement plus addPlannerTaskSession. After React flushes, verify the row and request the app's confirmCompanionSnapshot local save receipt. A failed receipt reports uncertainty.
- One in-memory undo survives closing the dialog until another recovery or app restart. It refuses changes to the calendar, subject, task, goal, zone or workspace and only restores changed fields or deletes the exact inserted replay. No automatic completion, history writes, new storage, cloud connections or credential handling.

## Review checks

Node tests cover expiry, duplicate clicks, replay identity, deferred practicals, prerequisite order, live and subject caps, free time, prior-day sleep, wrap-up, stale previews, linked dates and undo. The prepared frontend has existing type errors in generated shell and authentication code. Compare compiler diagnostics with a separately prepared baseline. The production build uses Vite.
