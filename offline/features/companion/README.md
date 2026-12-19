# Floating Pip for StudyFlow Offline

This module is opt-in. It displays in-app cards only while StudyFlow is running and the floating launcher is available. It uses the PC's local date and clock. It schedules no native alarms, network calls, emails, phone deliveries or background Gemini requests. Manually opened chats retain their existing provider and history.

## Integration for Astra

Use Node 24 and a fresh disposable copy with frontend dependencies installed. Run from its root after the existing offline preparation step. The commands below use a POSIX shell. On Windows PowerShell set `$env:STUDYFLOW_DISPOSABLE = "1"` instead of export.

```sh
export STUDYFLOW_DISPOSABLE=1
node offline/prepare.mjs
node offline/features/companion/apply.mjs
node offline/pip-check.mjs
npm run build
```

The installer uses Node built-ins. It checks for OfflineImport and the offline identifier, rejects a second installation, validates all anchors before writing, then installs the three runtime files in `src/assistant/localCompanion/`. Discard this copy when finished. Never commit the prepared sources.

| File under src/assistant | Exact insertion or replacement boundary |
| --- | --- |
| FloatingAssistant.tsx | Import before useFloatingPosition. Insert LocalPrompt before the petOpen panel branch. Reuse the launcher's viewport position, modal guards and focus target. |
| CompanionInbox.tsx | Import before useAssistant. Add LocalAgenda before the upcoming follow-ups strip. Replace the outreachEnabled declaration and the two empty-state strings about first contact. |
| AssistantSettings.tsx | Import before useAssistant. Remove legacy check-in variables from checkIns through the line before openModal. Replace section 3 through the line before the reply tone container with LocalSettings. |
| AssistantContext.tsx | Remove the old outreach refs and phone cancellation effect between pastMilestones and keys. Replace the unified outreach loop up to the queued askPip comment with a no-op for the existing context API. The previous loop could call Gemini for scheduled follow-ups even with general outreach off. |

Other modules may also edit AssistantContext or Settings. Keep the anchors outside any other replacements. No order dependency on A, B or C. For a missed session, a user click sends the cancelable window event `studyflow:pip-recover` with only `{sessionId: string}`. B must call `preventDefault()` synchronously to claim it. Otherwise the existing `openCalendarEvent(id, date)` opens Planner. D does not change a class, task or Focus entry.

## Try it

1. Open Settings → AI & Usage → Local Pip check-ins. Enable any of the three checkboxes. Leave desktop notifications enabled in StudyFlow. No key or OS notification permission is needed.
2. Schedule a study block starting in nine minutes, preferably from a task. Return to Dashboard and close Pip chat. The card shows local times and the task when linked. Tab to a button or Shift+Tab from the launcher. Enter or Space activates a button. Escape from the card dismisses it and restores launcher focus.
3. Snooze for five minutes, reopen the app and wait until due. Dismiss and reopen again. The same card should stay dismissed. Snooze is disabled if it would reach or exceed the end of the window.
4. Open Pip → Companion → Today → Today on this PC for the day's blocks, saved Focus time, Planner links, missed classes and settings. Mute affects all local alerts. Unmute here or in Settings.
5. For a short session, leave it uncompleted and observe the end check-in. A missed status exposes Review missed class. Elapsed time never changes status. Check the recap at 20:30 on a day with study blocks.

## Timing and persistence

- A visible, closed-chat launcher checks every 15 seconds and on focus, visibility and page restore. Settings, the assistant route, modals, command palette, hidden windows, a running or paused Focus session, completion and switch prompts, disabled StudyFlow desktop notifications, mute and 21:30–05:00 quiet hours suppress cards. There is no queue for expired windows.
- The start window is the last ten minutes before an upcoming class. The end window is the first fifteen minutes after an uncompleted block. One recap is eligible from 20:30 until 21:00 when study blocks exist. Explicit one-time requests made in Companion use a local card with a fifteen-minute window, independent of the three automatic switches. Coalesced or expired requests are skipped. A snoozed card is eligible for at most five minutes after its due time and only in its original window.
- The existing workspace writer stores `preferences.localPip` in the local SQLite snapshot. Presentation records the due batch, so dismissal requires no second save. A snooze explicitly allows one repeat. Only one card is shown at a time. A concurrent recap can wait for the current card. Keys use the kind, local occurrence date and exact ID, or the recap date. The ledger retains the most recent 512 keys or the current batch if larger. A rollback beyond retained history or a failed workspace save can replay a prompt. Import restores the imported workspace's own settings and ledger.
- The agenda reads today's and yesterday's Planner occurrences, keeps overnight study blocks and excludes sleep, free and non-study time. Task identity uses linkedTaskId. Session totals use only saved Focus history with matching calendarSessionId and subject. The recap uses the app's focusCredits day allocation, including interval breaks and recorded dates for older logs. Logged time alone does not imply attendance or completion.

## Verification

Run from an unprepared source checkout. The installer test prepares only a temporary fixture and also checks missing or duplicated anchors and the existing offline boundary checks.

```sh
node --test offline/features/companion/*.test.mjs
```

For an optional prepared browser test, run the following from the disposable root after building. Python Playwright and Chromium are required. Omit CHROMIUM to use Playwright's installed Chromium.

```sh
CHROMIUM=/usr/bin/chromium python offline/features/companion/smoke.py
```

The smoke test serves dist on loopback, uses synthetic data and a fake clock, and replaces Tauri IPC with a sessionStorage fixture. It exercises the real frontend and workspace writer. Native Windows SQLite persistence, OS sleep and WebView2 need a separate Windows check.
