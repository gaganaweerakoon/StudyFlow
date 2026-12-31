# Focus reliability after 2.3.0 · #153

Draft work on `work/bug-fixes` against `integration/next` at 05c66ca. Exact pushed revisions and results are on [#153](https://github.com/gaganaweerakoon/StudyFlow/issues/153). Synthetic profiles only.

- Reproduced a missing preference rendering 25 instead of 50. Both desktop providers now default to 50/10 and preserve valid saved choices. The timer and settings commit whole minutes on blur or Enter. Invalid drafts revert. Independent breaks leave Pomodoro preferences intact.
- Inactive configuration panels reserve room without accepting focus. Chromium checked identical dial bounds for Scheduled, Pomodoro and Custom at 1280×900, 960×700, 390×780 and 320×600. The two mounted cases in `.studyflow-preview/pomodoro.browser.mjs` cover settings, reload, old 25/5 values, incomplete edits, automatic and manual rounds, late wake and discard.
- Node 24 passed 33 timer, completion and refactor regression checks and six ownership tests. Pomodoro checkpoint e72aaa7. Revert the relevant commit to roll back without deleting profiles.

## Unattended timer recovery

Both desktop providers review a local running session after four measured hours, an hour of overtime, or a continuous 90-minute segment crossing local midnight. Acknowledgement follows the run ID. Short crash interruptions still freeze, paused time stays excluded and Pomodoro keeps its work deadline. The date and time picker uses device local time. Statistics use the configured calendar zone. The existing completion transaction consumes the run ID, history, XP and timer together. It creates no synthetic rating or automatic break on correction.

Synthetic Chromium with the offline provider and disposable IPC passed two scenarios in `tests/next/bugs/recovery.browser.mjs`. Start at 23:30, pause 23:50–00:10, reopen at 08:00, reject missing and out-of-range times, correct to 00:30 and verify one 40-minute record and 60 XP after replay. Continue, reload, start another run, wake after 50 hours and end now. Node passed 84 tests covering recovery, timers, completion, credits, records, workspace metrics, refactor regressions, release, LAN live focus and history corrections.

Records beyond the portable one-day interval limit use measuredFocusSpans and focusZone for local daily credits under one ID. No change to imported interval validation. Coordinator to verify achievement eligibility for these long records and paired compatibility. Native sleep and process termination remain device checks.

## Offline sound

Both providers use the shared audio player. Local MP3 effects are a quiet 0.75 s interaction, descending 4.20 s study cue and rising 3.95 s break cue. Only entry into completed work and a natural break deadline play long alerts. The provider binds live preferences for all existing callers. End, failure, timeout, mute and unmount release the source.

Three Node cases in `tests/next/bugs/sound.test.ts` passed. Chromium decoded the local files in an OfflineAudioContext and the mounted provider issued zero plays for two muted/quiet rounds, then exactly one start, study and break cue for an enabled round. Both TypeScript checks, offline preparation, Pip source checks and offline Vite build passed. All three hashed MP3s are present in dist. Hardware output and installed OS notification coexistence require Windows.

## Final verification for draft #162

The connected fixture exercises real IndexedDB with an existing history item. It verifies one new 60-minute row and a single XP award after a 20-hour clock jump, correction and reload. Connected widths were 1300, 960, 390 and 320 px. All three modes retained identical dial geometry at each width. Both providers now commit preferences and idle duration in the same render. The recovery cases also exercise legacy checkpoints without run IDs and the shared achievement evaluator with duplicate evidence.

Run from the root with the driver variables in [verification](../verification.md) set. Start the loopback Vite server in a separate shell with `node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 4617 --strictPort` for the connected case. Stop it after the browser suite.

```bash
node --import tsx --test tests/next/bugs/{sound,recovery}.test.ts src/utils/{focus*,studyRecords,workspaceMetrics}.test.ts tests/{studyflow-release,refactor-regressions}.test.ts tests/lan/{live-focus,history-corrections}.test.ts src/mobile/standalone/*.test.ts scripts/next/ownership.test.mjs tests/achievements/{bronze.test.tsx,cabinet.test.ts}
(cd .studyflow-preview && node --import tsx --test dashboard.test.mjs reminders.test.ts)
node --test --test-concurrency=1 tests/next/bugs/connected-focus.browser.mjs .studyflow-preview/pomodoro.browser.mjs tests/next/bugs/{recovery,sound}.browser.mjs
bun run lint
npm run check --prefix .studyflow-preview
node offline/prepare.mjs
node offline/pip-check.mjs
bun run build:offline
node node_modules/vite/bin/vite.js build --outDir ../connected-build
```

Results on Linux with Node 24, Bun 1.4.5 and Chromium were 143 Node tests, 21 dashboard and reminder tests and six mounted browser tests passing with zero failures or skips. Both TypeScript checks and production builds passed. Both builds contain all three sounds. Vite reported chunk size and dynamic import warnings. No native installation, signing or publishing. Earlier release notes below are historical.

---

# Reliability handoff · #153

**In progress** · chakablast812 · `work/bug-fixes` → `integration/next` via draft #154.
Base 975cd925796168396db85a97f3f39ca2d49444b0. Reproduction baseline 50e7bf1566d7d0f3d8c993a7b611914c5483227a.
See [#153](https://github.com/gaganaweerakoon/StudyFlow/issues/153) for pushed revisions and [verification](../verification.md) for release gates.

## Defects in priority order

| Severity and platform | Synthetic reproduction and cause | Fix and evidence | Remaining risk |
| --- | --- | --- | --- |
| P1 Android privacy | Seed a synced profile with email and 500 XP. Erase or restore an older backup without progress. Reload shows prior fields because replacement merged omitted properties. | 1be1436 replaces snapshots, 243fce5 checks active IndexedDB and re-exported JSON after restart. tests/next/bugs/storage-replacement.mjs passed both paths. | Safety copies are intentionally separate from active state. |
| P1 Windows and Android | Start unrelated offline timers at 1 and 2 seconds. Pause Android for a break at 10, reconnect at 20. Start-time comparison discarded the earlier run without recording it. | 9bd8be5 keeps both local until one closes. tests/next/bugs/focus.test.mjs exercises both orderings, older desktop reply and successor. | Both peers need the fix to protect both clocks. Test actual handoff on devices. |
| P1 Windows and Android | Daily reviews 10 → 11 and 12. Lose the commit reply, edit another phone task and reconnect. Merging against the old baseline counted phone reviews twice, saving 15 instead of 13. | 87c8040 records phone contributions with the Windows commit until acknowledged. tests/lan/exchange.test.ts repeats loss with fresh edits. | Check actual process death and restored journals on a paired build. |
| P2 Windows download | Released v2.2.7 links to Android 10. Current bundled links use published 11. The old regression expects unpublished Gradle build 12. Static cards cannot discover future releases. | 075eee5 selects the highest stable standard build with valid uploaded APK metadata, and binds label, link and code. Native registration and QR dependency requested on #152. | Never use Recovery as the standard upgrade. |
| P1 Android privacy | Export a populated profile to portable SQLite. SQL.js found private profile fields in phone-v1. | 33f446b restricts import/export to study records. storage-sqlite.mjs verifies the outgoing file and legacy input isolation. | Existing exports can contain private data. |
| P1 Android restore | Leave SQLite review open, start focus and confirm the old preview. A stale snapshot cleared the new timer. | f92c6eb binds review to the original data. storage-stale.mjs verifies the new timer survives. | Repeat on an installed app. |
| P1 Android attachments | Load a note with two PDFs with one ID. Editing one could overwrite both. | 5d88ea2 rejects ambiguous imports and updates the selected object in legacy copies. storage-attachments.test.ts covers notes, drafts and reuse between notes. | Already overwritten bytes need a good backup. |
| P1 paired PDFs | Remove first of two same-name PDFs on phone or replace Windows bytes. Note-level marks and cached strokes followed the wrong document. | 05e9be6 clears obsolete marks and checks PDF ID and bytes. sync-pdf.mjs checks survivors and unrelated metadata. | No automatic repair for previously misplaced ink. |
| P2 sync | Edit then undo on Android while editing the same task on PC. An automatic reconnect write repeatedly hit the pending-edit guard. | af2e888 adds optional pending keys on full snapshots only. sync-reconnect.mjs checks explicit review and unrelated edits. | Old peers retain the refusal without the review hint. |
| P2 Android alerts | Reject the first native alarm and resume with unchanged permission. The schedule was incorrectly cached. | bbdf19d retries incomplete schedules on refresh. tests/standalone/persistence.cjs covers retry, silence and deduplication. | OS refusal beyond the deadline still prevents delivery. |
| P3 Android Tasks | A workspace with 1,000 overdue rows mounted every row at once. | 7bce735 uses the same eight-row batches as other groups. tasks.mjs confirms 8 → 16 and editing row 1,000 through search. | No installed-device performance claim. |

## Checks through 7bce735

Linux, Node 24, disposable synthetic data. 46/46 focused Node cases passed including focus, model, reminders, exchange and stale approvals. Both Chromium screensaver cases passed with a simulated bridge. The isolated #131 reminder changes passed the 21 dashboard/reminder cases. Shared breaks remain from #134.

No installed Windows or Android pair here. Native notifications, physical keyguard, OS kills and real LAN measurements remain open. Roll back individual changes by reverting their commits on this branch. Preserve current data and verified safety copies. Reverting does not repair already lost sessions or previously inflated counts.
