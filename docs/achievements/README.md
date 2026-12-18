# Developer A · Deep Focus Craft Bronze

Milestone 1 on `feat/v2.1-achievements`, based on `cf79115bfe23bd236dc0c1b20f0ce9a7b5605c88`. One offline award and its gallery detail are implemented in the feature modules. The production mount is pending shared-file integration. No new dependencies, XP changes, art, native commands or database migrations.

## Integration handoff

- **E and the workspace owner** — `workspace.patch` contains the proposed three shared-file edits. From a clean copy at the common base with this feature present, check with `git apply --check docs/achievements/workspace.patch`. At integration, apply the patch or port the hunks to the assembled provider. It adds an optional `achievements` field to the workspace snapshot, wires the confirmation from the ordinary save, clears it on Study Data reset and mounts the detail above the Focus history rail. It preserves the existing XP ledger. The future gallery route should resolve `ach.deep_focus_craft` and reveal tier 1 only inside the current workspace. No new router. Guard legacy links when the gallery is unavailable.
- **C** — Pass only settled completed history to `useBronze`. Provide `Review.pending` for disputed run IDs and `Review.acceptedPhone` for reviewed phone IDs. The proposed mount consumes approved inbox IDs. The full replica review feed is still required for broader sync. Windows retains active-timer precedence. The evaluator holds competing evidence without mutating it. The workspace hook runs on history, scope, review or zone changes, independently of timer ticks.
- **B** — The version 1 event example is `tests/achievements/pip-event.json`. Call `pipEvent` only after durable acknowledgement and verify owner/workspace at dispatch. Use `grant_key` for idempotency. Suppress historical or remote backfill. A temporary Focus suppression is a deferral. Maintain delivery, dismissal and equipment outside the grant. Bronze unlocks one medal and no cosmetic. This milestone sends no message.
- **D** — `manifest.json` enumerates 27 progressive/personal medals, two discoveries, two trophies, four Pip items and one illustration. Five fallbacks and six text titles are separate. No new files of artwork are bundled. Count every future export and fallback against 3 MiB. Require file digests before enabling generated assets. The next art decision is one original Nano Banana sample.

## Evidence map

| Family | Current evidence and boundary |
| --- | --- |
| Deep Focus Craft | Enabled in the adapter. Reviewed interval history through `src/utils/focusCredits.ts` and `src/study/intervals.ts` supports exact break subtraction. Rated PC completions in `src/context/AppContext.tsx` preserve elapsed seconds as fractional minutes. Unrated PC switches, plans and duration-only entries cannot prove a completed run. Phone totals need an accepted receipt. |
| Sustainable Rhythm and Long Horizon | Exact intervals support day splits, weekly totals and streak-free progress. Without pause timestamps or an original zone, hold any historical claim needing those details. |
| Planning Accuracy | Forward-only until immutable plan evidence exists. Lock at the later of creation and one hour before scheduled start, if created at least 15 minutes ahead. Retain original and cancellation history. Match explicit links first, consume each active second at most once and leave ambiguous matches uncredited. |
| Backlog Recovery and Meaningful Delivery | `TaskItem` has status and due date. Capture creation, completion, reopening, baseline cohort membership and deletion history going forward. A current done flag cannot establish those dates. |
| Milestone Finisher | `GoalMilestone.taskId` is singular. Evaluate at goal level across at least two distinct settled task IDs on different milestones once link times and focus evidence exist. Avoid awarding twice for a linked task. |
| Subject Comeback and Gentle Restart | Require known history coverage, subject age, pauses and reviewed deletion evidence. An empty imported period cannot prove a break. |
| Personal Calibration | Needs reliable starts, original targets, false starts and outcomes. Completed rows alone bias the denominator. |

Only the first rule is active. Start day determines cap allocation. Exact intervals retain their own zone. The proposed host uses calendar zone for legacy timestamps and never invents an exact split for cross-midnight legacy totals. A completed run of 1,500–5,400 active seconds qualifies after a verified five-minute separation from the preceding measured run. The first requires no preceding run. The cap is three per start day.

## Persistence and recovery

`src/desktop/storage.ts` queues versioned workspace snapshots. The Rust store in `src-tauri/storage/src/lib.rs` uses a revision-checked JSON document. Browser workspaces in `src/browserWorkspace.ts` are account-keyed. The proposed adapter embeds the reward ID and grant in a single ledger record. Active profiles come from verified sessions, browser account scope or the one local SQLite profile with a generated workspace UUID retained with its first award. The adapter excludes demo and private-site mode. A foreign ledger must be reviewed, never re-keyed. Calendar credentials confer no rights.

Use `correctCorruption` only on reviewed corrupt records. Retain its tombstone across replay. Only trusted authorized corrections may enter `mergeReviewed`. Routine history edits recompute visible progress and keep an earned medal. Recompute from verified history after a failed pre-commit write. After lost acknowledgement reopen the committed snapshot before retrying. A pre-feature build may discard unfamiliar fields on resave. Preserve a verified backup before rollback and retain any newer work separately. Revert only this feature commit and any later integration hunks, with no destructive schema rollback.

## Checks

Run from the source root with the dependencies installed.

```sh
node --import tsx --test tests/achievements/bronze.test.tsx src/utils/focusCredits.test.ts src/utils/analyticsDuration.test.ts
git apply --check docs/achievements/workspace.patch
```

17 passes on Node 24 with a disposable SQLite database and the existing snapshot writer. The fixture uses seven prior study days plus one 23:50–00:20 Colombo session with a 00:00–00:05 break. The result is 600 seconds then 900 seconds, one additional block and one entitlement. Includes restart after lost acknowledgement, duplicate evidence, definition changes, corrections, foreign accounts, DST, bad timing, gallery status and manifest checks.

Targeted strict type check in the isolated verification checkout with TypeScript 5.9.3 and the selected source dependencies:

```sh
node_modules/.bin/tsc --target es2022 --module esnext --moduleResolution bundler --strict --jsx react-jsx --skipLibCheck --noEmit --allowImportingTsExtensions src/achievements/*.ts* --allowJs --resolveJsonModule tests/achievements/*.tsx
```

For the disposable React fixture bundle `tests/achievements/preview.tsx` with esbuild and load it in a page with a root div. At 320 and 1366 px, activate the summary with Enter and verify the seven-block state. Complete the eighth, simulate failure, acknowledge the save, edit history and switch owners. Verify pending → failed → earned, retained medal with seven current blocks, then no other-owner detail. This is a functional fixture without the full theme.

Verified against hash-matched selected repository sources via GitHub. The patch applied cleanly and the three mounted sources transpiled in the temporary checkout. Full application build, installed Tauri persistence, native Windows UI, real Android device sync, portable backup round trips, full theme review and mixed-version restore remain unqualified.
