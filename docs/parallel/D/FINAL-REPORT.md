# StudyFlow Dev D — final handoff to Dev A

**Owner:** @chakablast812 · **Date:** 2026-12-14 · **Scope:** PRD v1.0, M3, 17 requirements, acceptance lead A07/A08/A09.  
**Disposition:** Dev D implementation pass complete; integration and target acceptance **OPEN**. No installer, production activation, real Google operation or release authorization is implied.

## 1. Immutable revisions and evidence

- **Last Dev D tested revision:** [`78fd802c5413112828ca612c42daa771c564ffb0`](https://github.com/gaganaweerakoon/StudyFlow/commit/78fd802c5413112828ca612c42daa771c564ffb0). Independently checked the SHA, ancestry and GitHub Actions result/logs for this handoff. [Source checks run 49238605187](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/49238605187) completed successfully: source and Android-source jobs passed. The All regression tests step logged **469 passed, 0 failed**; separate suites also ran. The earlier lead report of 490 local tests is a separate historical run, not the count from this CI step. CI logs explicitly show A07, A08, A09, F1 600/900-second parity, recurrence/slot checks, and mounted desktop/companion smoke passes. TypeScript and production web build passed. Android-source built the web bundle and compiled debug Kotlin; no APK installation.
- **Current main inspected for this handoff:** [`133ca2a0b115ad5f5f0a43f8bb3e4a89a98dca9a`](https://github.com/gaganaweerakoon/StudyFlow/commit/133ca2a0b115ad5f5f0a43f8bb3e4a89a98dca9a), seven commits ahead, zero behind. [Exact comparison](https://github.com/gaganaweerakoon/StudyFlow/compare/78fd802c5413112828ca612c42daa771c564ffb0...133ca2a0b115ad5f5f0a43f8bb3e4a89a98dca9a). [Run 49239535606](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/49239535606) was in progress when inspected; the general regression step had succeeded, but full CI, focused retest and installed qualification were not established. This is a reviewed source SHA, **not** a fresh local test SHA. The report-only commit created after this review is not a new tested implementation revision.
- Source of assignment: `StudyFlow-Dev-D.zip`, specifically `SF-D-Tracker.csv` (exact 17 IDs) and `StudyFlow-PRD-v1.0.md` (acceptance definitions); [Dev D handoff at reviewed main](https://github.com/gaganaweerakoon/StudyFlow/blob/133ca2a0b115ad5f5f0a43f8bb3e4a89a98dca9a/docs/parallel/D/handoff.md). Also inspected reports R1, current App/AppContext, desktop binding/workspace host, native command registration, test source, CI workflow and relevant A/B/C/E reports. Prior test evidence is attributed, not represented as newly executed here.

### Dev D implementation commits

| Change | Result SHA | Recorded evidence |
|---|---|---|
| SF-D-001 — revisioned ID-based study operations and parity vectors | [f19f5b745f6424dc20e6d2d3786dea1bc288c597](https://github.com/gaganaweerakoon/StudyFlow/commit/f19f5b745f6424dc20e6d2d3786dea1bc288c597) | [R1](reports/SF-D-001.md): 77 selected tests, lint/build; same-title exact link, replay, serialized restart, milestone reversal, recurrence, historical credits. |
| SF-D-002 — Windows publisher authorization/queue fencing | [a5705bcfcab0f8b05ae27166790f8145966c7542](https://github.com/gaganaweerakoon/StudyFlow/commit/a5705bcfcab0f8b05ae27166790f8145966c7542) | [R1](reports/SF-D-002.md): 81 selected tests, lint/build; fake Calendar, ETag, lost ACK, revocation, owner changes. |
| SF-D-003 — measured Focus History/Today/Analytics | [c3717cdf338cc551b859fadd9e96fe6e821fe008](https://github.com/gaganaweerakoon/StudyFlow/commit/c3717cdf338cc551b859fadd9e96fe6e821fe008) | [R1](reports/SF-D-003.md): 93 selected, broader 478 Node tests, lint/build; Chromium overnight fixture, DST, duplicate credit, legacy totals, IndexedDB reopen. Actual immediate parent c1de67e; report describes earlier test baseline f77ae62. |
| SF-D-004 — shared Planner slot validation, exact edit baselines and recurrence preview | [78fd802c5413112828ca612c42daa771c564ffb0](https://github.com/gaganaweerakoon/StudyFlow/commit/78fd802c5413112828ca612c42daa771c564ffb0) | [R1](reports/SF-D-004.md): 105 selected tests, lint/build; mounted task-planner, agenda-date, planner-focus; CI above. |

All four commits are ancestors of reviewed main. No additional Dev D implementation commit is claimed.

## 2. Requirement-by-requirement ledger (17/17)

**Status key:** SOURCE PASS / OPEN means the specified narrow regression passed; it does not certify the entire requirement. PARTIAL / OPEN means some behavior is tested but material functionality or coverage is missing. DEFERRED / OPEN means deliberately disabled under the pilot contract. Every requirement remains open until its complete integration and applicable installed/device acceptance passes. Evidence tags D1–D4 refer to the four reports above; CI refers to the pinned successful run; A-ref refers to [A's JVM reference parity report](../A/reports/SF-M2-A-001.md) and [hourly parity commit](https://github.com/gaganaweerakoon/StudyFlow/commit/25c48c3ffdf9c6699ad41881c309c57000ef4911). Evidence is Linux synthetic unless expressly specified.

| ID / priority | Status | Evidence and limitations | Remaining dependency / retest |
|---|---|---|---|
| PLAN-01 P0 — common mutation path | PARTIAL / OPEN | D1 `applyStudy`: exact revision/operation receipt, conflict/replay. D4 shared `validPlannerSlot`, stale drag/editor baseline. CI passes. Current AppContext still has separate ordinary creation/move state setters and queue projection; no complete verified common transaction demonstrated for all entry points. | E route manual/drag/resize/Pip/import/micro-review through one reviewed service; B atomic owner CAS for schedule, task/goal links, reminder work, Calendar and C outbox, readback and failure injection. |
| PLAN-02 P0 — task identity | SOURCE PASS / OPEN | D1 A07 exact T1/T2, wrong subject rejected, B2 move/replay, unchanged T1; D4 mounted task-planner, subject validation and reload. Not full list/board/subtask/deadline/priority/bulk acceptance. | E/B installed task persistence, failed save no phantom link, exact Pip move and all task operations; A/Neon paired parity. |
| PLAN-03 P0 — calendar behavior | PARTIAL / OPEN | D4 overnight slot and valid dates/times/zones; mounted agenda-date and planner-focus; D3 interval analytics excludes planned credit. Day/week/month/agenda, filters, alarms, hide-past, all non-counting and unassigned paths not exhaustively qualified. | E exercise all views and alarms from actual saved state, B persist zone and recurrence, A compare Android and non-academic exclusions. |
| PLAN-04 P0 — goals | PARTIAL / OPEN | D1 exact task-linked M2 false/true/false and G2 0/1/0, unrelated T1 unchanged; goal progress regressions. No full target-preview/manual ordering/all goal categories or replicated conflict acceptance. | E integrate complete/reopen and target preview in verified save, B durable goal progress, C replay/duplicate suppression, A paired UI. |
| PLAN-05 P1 — recurring edits | PARTIAL / OPEN | D1 original occurrence key survives move/remove/series retime; D4 28-day reviewed preview excludes overrides/removals and invalidates stale confirmation, overnight slot accepted. Materialized dates only in v1 operations. | E/B versioned future/template persistence, stable original keys and tombstones across zone changes; atomically invalidate obsolete alarms; C/A delivery and both-device reminder tests. |
| PLAN-06 P1 — Today | PARTIAL / OPEN | D3 common measured history and DailyTimeline, DashboardView with overnight slices; CI exact Planner-to-Focus. Other Today cards, peer freshness, widgets and Android agreement not fully covered. | E mount owner-backed source records and stored calendar zone; C offline freshness; A/Neon widget/Today parity for notes, due tasks, review count, subject pace and quick-start. |
| CAL-01 P0 — consent and target | PARTIAL / OPEN | D2 fake connect/denial produces no writes; publisher checks bound owner, subject, workspace and safe secondary ID; minimal settings/coverage. B-008 adds owner/device/subject vault and session fence. | B/E native scoped command registration, target verification, fresh consent and grant binding; verify exact calendar.app.created scope plus necessary identity only, no primary calendar, no Drive scope, dedicated target/privacy UI, authorized live check. |
| CAL-02 P0 — one Windows publisher | SOURCE PASS / OPEN | D2 publisher restricted to Windows and verified context; wrong/unbound/stale grant cannot dispatch. Fake reconnect tests; legacy browser publisher must remain isolated. | E one mounted publisher per verified generation; C/A phone edit through permitted route while PC off, pending status on phone until Windows processes, no Android/web writes; native cancellation and real device test. |
| CAL-03 P0 — deterministic IDs/queue/ACK | SOURCE PASS / OPEN | D2 nativeCalendarSync fake offline create/restart, lost create 409 GET, two edits coalesce, If-Match, exact opRevision, no B send/stale ACK, one final event. | B durable owner-scoped queue CAS and native grant/target check on each send and response; E verified registration/remount; C transport, authorized A08 including PC offline and account switch. |
| CAL-04 P0 — edits/deletion/disconnect | PARTIAL / OPEN | D2 fake 412 and 404/410 pause preserving plan, revoked permission, no delete from local absence. Withdrawal preview read-only; no qualified native conditional withdrawal. | B/E explicit reviewed withdrawal with fresh exact target, owner markers, ETag, conditional remove, suppression receipt; disconnect invalidates local authority without bulk deletion even offline. Test remotely changed/deleted events and revoke live only in pilot. |
| CAL-05 P0 — pilot coverage/privacy | SOURCE PASS / OPEN | D2 fake fixture one ordinary event; recurring/free excluded and queue lacks private notes/location canaries; settings reports coverage. No full real-account inspection. | E show eligible/excluded counts and deliberate private fields opt-in; B native target allowlist; A disposable pilot check sleep, meals, free, non-counting, history and recurrence do not publish. |
| CAL-06 P1 — expansion | DEFERRED / OPEN | D2 recurring, exam and import coverage disabled; fake phone-created Google events not imported. Stable recurrence vectors are local only, not provider publication. | Dev A authorize a separate pilot expansion only after recurrence dedup/stable IDs, exam opt-in, isolated import cursor/recovery/conflict tests; do not enable now. |
| FOC-01 P0 — historical record | SOURCE PASS / OPEN | D1 stable H1 and append-only evidence, replay/collision, valid breaks, correction, cancel/undo, zero Planner rows. D3 shared projection; E-005 revalidates reviewed intake. | E/B verified transaction, historical time/subject/source validation, durable correction/cancellation/undo and award idempotence, exact history routing; C/A approved source mapping and installed replay. |
| FOC-02 P0 — accurate elapsed time | PARTIAL / OPEN | Existing focusTimerLogic and mounted planner-focus cover exact remainder, pause/break, overtime, completion and reopen; D3 measured intervals and no planned-duration inflation. No proof of full monotonic anchor, sleep/reboot/clock anomaly coverage on installed devices. | E/B persist real transitions/anchors, capture actual pause intervals (not guessed), review suspicious jumps and recover after shutdown/sleep; A installed Android process death/clock tests. |
| FOC-03 P0 — analytics | SOURCE PASS / OPEN | D1/D3 exact H1/F1 10+15=25, duplicate ID dedup, unplaced legacy totals, DST repeat, planned vs actual without completed-block inflation. Chromium overnight, A-ref Kotlin eight interval scenarios; CI F1 600/900. | E persist zone and full interval projection, confirm actual timer completion and history/Today/Analytics all agree; A/Neon integrate Kotlin reference in installed app and compare weekly/monthly/quality/adherence/distribution/trends/consistency. |
| FOC-04 P1 — ownership transfer | PARTIAL / OPEN | Existing `focusSwitchCommit.test.ts` atomic outgoing history/incoming timer/XP/receipt, retry no duplicate, failed write no mutation, foreign or stale authorization rejected; CI mounted Android Companion-to-desktop handoff (browser/loopback only). | B owner transaction/generation, C physical authenticated pairing and offline overlap reconciliation, E/A single acknowledged owner, read-only unreachable mirror and device handoff; A06 dependency remains open. |
| FOC-06 P1 — readable daily view | SOURCE PASS / OPEN | D3 DailyTimeline hourly planned/actual, accessible summary, 10m/15m and 25m UTC, 1h10m legacy unknown-placement marker, exact history ID; DST and format regressions. | E persisted per-workspace zone, installed History deep link and daily view; A/Neon equivalent Android heatmap/hourly view and accessibility review. |

FOC-05 is Android-experience ownership outside Dev D's 17; A/Neon own it. No requirement has been marked globally accepted.

## 3. Acceptance flows — explicit expected and observed evidence

### A07 — identical titles, exact milestones, restart

**Status:** automated PASS (operation fixture and supporting mounted regressions); integrated PRD acceptance OPEN, installed Windows/Android UNVERIFIED.

Fixture `src/study/parity.json`: same title `Review • පාඩම`, Physics T1, Maths T2, schedule only T2 as B2 at 17:00 on 2026-12-31. Reviewed move uses B2 + T2 and revision 3 to 19:00 Asia/Colombo. Wrong subject placement is invalid; stale revision 2 conflicts; exact operation replay is a no-op. Serialized state survives every commit. Completing/reopening T2 changes only its linked milestone M2 false → true → false and G2 0 → 1 → 0; T1 byte-equivalent. Additional recurrence fixture S1 original 24 Dec moves to 25 Dec; 7 Jan tombstone remains removed after series retime. `studyOperations.test.ts` asserts these results. D4 browser task-planner confirms exact identity/move/reload behavior on a related fixture (not the whole PRD sequence), agenda-date and planner-focus passed; CI explicitly passes both A07 unit cases. No full Pip-to-native transaction restart claim.

**Dev A installed steps:** on disposable verified Windows workspace, create T1/T2 and a Maths goal with one milestone linked to T2. Schedule only T2; ask Pip to move it to 19:00, inspect exact subject/task/block IDs and approve; fully close and relaunch/unlock same owner. Confirm T1 untouched, only B2 moved; disable network, complete/reopen T2; verify M2 and G2 transitions exactly once, relaunch again. Inject failed/stale save and verify no success toast/link or Calendar/sync outbox mutation. Compare paired Android after authorized sync, replay twice, confirm one B2 and unchanged Physics task. Repeat recurring move/remove, future/series preview, zone change and both-device alarm invalidation. Collect owner-scoped SQLite readback and operation IDs; do not expose private data.

### A08 — one event after offline rescheduling and safe revoke/switch

**Status:** fake-adapter and session regression PASS; installed Windows, Google Calendar web/Android live result UNVERIFIED. No live consent or pilot was used.

`nativeCalendarSync.test.ts` exercises deterministic event ID, dedicated calendar, zero writes on mere connect or denied consent, offline create/restart, 409 read-back rather than blind retry, ETags and exact opRevision, remote edit 412/deletion 404/410 pausing, revoke preserving local work, no delete from local absence and no import. In SF-M0-001/A08 case A publishes once; offline moves to 12:00 then 16:00, queue serialized and coalesced to one pending item. Response races leave; no stale ACK consumed. B (even same subject/workspace-looking fixture, different owner) sends zero; old A sends zero; new verified A reconciles same ID once, then no work. Exactly one fake event at 16:00, one update. Tests validate absence of private canaries and exclude recurrence/free. This is not evidence of an actual Google event, actual OAuth revocation, or installed secure vault.

**Dev A authorized pilot steps only:** after B/E native registration and review, in disposable Google account A on installed Windows enable Calendar with scope/target review; verify dedicated StudyFlow calendar and one eligible event in Google Calendar web and Google Calendar Android, same event ID. Disable PC network, reschedule twice (12:00, then 16:00); confirm local final plan/pending queue, restart offline, reconnect. Verify one event at 16:00, not three or a primary-calendar write. Independently edit remote event and then test remote deletion on separate fixture: pause for review, preserve local plan, no blind overwrite/recreate. Revoke Calendar app access in Google account, verify dispatch/ACK pause and queue retained; sign out, switch to disposable account B, confirm zero A operations or target leakage. Test reconnect as A only with fresh verified grant and exact target; no auto adoption of old queues. Disconnect must not bulk-delete; separately review explicit withdrawal with ETag and matching markers if authorized. Phone edit while Windows off must show pending and not independently publish. Capture redacted event ID, operation IDs, target/owner checks and web/Android observations. No production account, installer release, or permission expansion authorized by this report.

### A09 — overnight credit, History and Analytics

**Status:** deterministic unit, mounted Chromium, and Kotlin/JVM reference parity PASS; full installed Windows/Android and physical ownership-transfer acceptance OPEN.

Two distinct fixtures must not be conflated:

- D parity H1: Colombo 2026-12-31 23:50 to 2027-01-01 00:20; break 00:05–00:10. Absolute half-open active intervals: 10 minutes on Dec 31, 15 on Jan 1, 25 total (600 + 900 = 1500 seconds). In UTC all 25 minutes on Dec 31. Exact replay no new credit; changed payload under same operation ID conflicts. Correct removing break gives 10 + 20 = 30; cancel gives 0; undo gives 30; original evidence retained; zero Planner rows. Invalid overlapping pauses rejected. `studyOperations.test.ts` and `workspaceMetrics` exercise daily/monthly splits, duplicate ID and unknown placement, planned vs measured actual.
- C/A wire F1 (`contracts/sync/v1/pilot.json`): Colombo Dec 12/13, same 600/900 seconds, 25 minutes in UTC on Dec 12. D3 `tests/analytics-duration/overnight.cjs` in Chromium confirmed the two daily timeline labels 10m/15m, UTC 25m, unknown legacy 1h10m, and exact Recent history ID F1 after IndexedDB reload with 25m. Unit tests assert exact unrounded chart values. A JVM reference matches eight time-zone/interval scenarios and 21 replay results; not installed Android. E-005 now adds shell hash routing, owner-backed projection and stored zone; installed route/close-reopen still unverified.

**Dev A installed steps:** use authorized synthetic historical entry in verified Windows with calendar zone Asia/Colombo; record actual start/end and five-minute break per H1 (or F1 on its own dates). Inspect Recent History total 25m, Today/DailyTimeline and Analytics each date 10m/15m, monthly totals and UTC 25m. Fully quit/reopen, repeat delivery twice; same entity/receipt and no duplicate credit/XP/Planner row. Correct, cancel, undo/reopen and re-read: 30, 0, 30, original immutable interval evidence preserved. Reopen correct workspace using #focus/history/H1 or F1, confirm exact row only. Test actual running timer with pause/resume, overtime, sleep/reboot and suspicious clock adjustment (never award planned full block). On physical Android sync/reopen and compare same dates and totals; disconnected mirror cannot acknowledge successful ownership switch. Test approved connected transfer with one owner, outgoing history + incoming timer + receipt atomic; simulate lost ACK and simultaneous independent offline sessions preserved for review. Capture redacted IDs and measured totals on both devices.

## 4. Concurrent main changes requiring requalification

Comparison above establishes seven commits since D4. No direct edits to D's `src/study`, D test files, PlannerView or nativeCalendarSync implementation in this range; important consumers and native authority changed:

| Commit | Risk / integration consequence |
|---|---|
| [535a99a737662e3972919cc86adb6cb053267afc](https://github.com/gaganaweerakoon/StudyFlow/commit/535a99a737662e3972919cc86adb6cb053267afc) C-007 | Windows CNG device credentials/protected peer state. Recheck verified identity/pairing and FOC-04/A07/A09 cross-device. |
| [e2aa3596469cf603dfdb4e79948fef498f6ae7a5](https://github.com/gaganaweerakoon/StudyFlow/commit/e2aa3596469cf603dfdb4e79948fef498f6ae7a5) B-007 | Native enrollment, owner handles, document loads/CAS; E must register wrappers and mount verified binding. A07/A09 restart and failed-write tests on actual owner SQLite, A08 queue ownership. |
| [b72cc4194d144bd13159fc539901988995b3cda1](https://github.com/gaganaweerakoon/StudyFlow/commit/b72cc4194d144bd13159fc539901988995b3cda1) E-005 | Reviewed Focus intake, persisted workspace zone, App hash routing and history projection, Settings, publisher host. E reports 98 tests, TypeScript/build; prior native Windows close/reopen failed after bootstrap (see [run 49237648520](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/49237648520)). Current source inspected shows projection and route, but verified native entry/actual installed reopen not certified. Recheck exact route/owner, receipts, cancellation, actual timer intervals and common mutation path. |
| [78ed6c5037f5af267edcd4bf82de489e36ec2257](https://github.com/gaganaweerakoon/StudyFlow/commit/78ed6c5037f5af267edcd4bf82de489e36ec2257) C-008 | Bounded paired delta exchange, prerequisite recovery; test replay/lost ACK, offline freshness, mirror authority and cross-device data. |
| [5ea9839cbd8ed16e8c71632fbf33927bbd3d7cd5](https://github.com/gaganaweerakoon/StudyFlow/commit/5ea9839cbd8ed16e8c71632fbf33927bbd3d7cd5) E-006 | Windows Notes fixture selector only; no direct change to D's flows, but not proof installed study flows now pass. |
| [9492b3901642561329e7759a4299a43c2e46176c](https://github.com/gaganaweerakoon/StudyFlow/commit/9492b3901642561329e7759a4299a43c2e46176c) C-009 | Disabled structured-v2 candidate, scoped task retirement. No new live route; ensure exact task links, retained history and no unrelated deletion if later enabled. |
| [133ca2a0b115ad5f5f0a43f8bb3e4a89a98dca9a](https://github.com/gaganaweerakoon/StudyFlow/commit/133ca2a0b115ad5f5f0a43f8bb3e4a89a98dca9a) B-008 | High-risk A08 interface change: owner/device/subject-scoped vault, native session fencing, explicit fresh grant; B reports 35 Node, nine native harness tests, storage, lint/build and Windows GNU cargo check, not installed. Current `src-tauri/src/main.rs` still registers legacy google_calendar_* commands, no ScopedCalendar wrappers shown; [B handoff](../B/handoff.md) explicitly requires E registration and target verification. Do not activate verified publishing until E maps native scoped grant/connect/resume/invalidate/disconnect and rechecks target/authority on every dispatch and ACK. |

Current source also shows `desktopBinding` binds optional native grant and `openDesktopWorkspace` creates Windows Publisher only on valid grant. Offline local access must not become service authority. `AppContext` still separately sets sessions and Calendar state on creation/move; confirm a single verified atomic service and real storage readback before marking PLAN-01 or A07/A08 accepted. Keep receipt.request and preview fingerprints local; no derived credits/charts on wire; Pip maps to manual in SYNC-01. Use entity revision separately from local snapshot CAS revision.

## 5. Reproduction and release gates

No authenticated repo checkout/test runtime, installed Windows or Android device, or authorized live Google session was available in this final handoff. I used GitHub source/CI inspection and the original ZIP context; the ZIP's bundled source is an older fallback and was not executed as if it were latest main. No fresh test rerun claimed. The commands below are for Dev A to run from a real disposable checkout with Node 24, Bun 1.4.5 and locked dependencies. Pin the exact revision being tested, and repeat on latest main if it changes. For a clean test workspace (not a developer's dirty checkout):

```sh
git clone https://github.com/gaganaweerakoon/StudyFlow.git StudyFlow-review
cd StudyFlow-review
git checkout --detach 133ca2a0b115ad5f5f0a43f8bb3e4a89a98dca9a
git rev-parse HEAD
bun install --frozen-lockfile
node --import tsx --test src/account/*.test.ts src/utils/study*.test.ts src/utils/workspaceMetrics.test.ts src/utils/goalProgress*.test.ts src/utils/focusTimerLogic.test.ts src/utils/analyticsDuration.test.ts src/integrations/googleCalendar/*.test.ts src/companion/offlineFocus*.test.ts src/companion/focusSwitchCommit.test.ts
node --import tsx --test src/utils/*.test.ts src/assistant/*.test.ts src/companion/*.test.ts src/firebase/*.test.ts src/integrations/googleCalendar/*.test.ts src/integrations/googleDrive/*.test.ts src/mobile/*.test.ts src/lab/*.test.ts server/*.test.ts server/companion/*.test.mjs
node --import tsx --test src/desktop/*.test.ts src/account/*.test.ts src/sync/*.test.mjs
bun run lint
bun run build
```

Mounted browser checks with a disposable loopback fixture (clear real provider credentials from environment; no production writes). Run Vite in a separate terminal or background it locally; stop it when done. These are test fixtures, not installed clients.

```sh
export RUNNER_TEMP="$(mktemp -d)"
npm install --prefix "$RUNNER_TEMP/pip-browser" playwright@1.55.0 --no-audit --no-fund
"$RUNNER_TEMP/pip-browser/node_modules/.bin/playwright" install --with-deps chromium
export PIP_DRIVER="$RUNNER_TEMP/pip-browser/node_modules/playwright"
bash .github/scripts/mounted-studyflow-smoke.sh
node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 4191 --strictPort
```

In second terminal use the same PIP_DRIVER path and wait for Vite startup:

```sh
FIXTURE_ORIGIN=http://127.0.0.1:4191 node tests/analytics-duration/overnight.cjs
TASK_PLANNER_ORIGIN=http://127.0.0.1:4191 node tests/task-planner/acceptance.cjs
AGENDA_DATE_ORIGIN=http://127.0.0.1:4191 node tests/agenda-date/acceptance.cjs
PLANNER_FOCUS_ORIGIN=http://127.0.0.1:4191 node tests/planner-focus/acceptance.cjs
```

Android source/reference verification (not installed). Set SERIALIZATION_CP to kotlinx-serialization JSON and core JVM jars 1.8.1; Kotlin/JVM 2.1.20, JDK 21 for reference; use Java 17/Gradle 8.11.1/Android SDK 35 for Android build as per CI:

```sh
node --import tsx tests/android-pilot/desktopCases.mjs > /tmp/studyflow-desktop-cases.json
kotlinc tests/android-pilot/*.kt -cp "$SERIALIZATION_CP" -d /tmp/studyflow-replay.jar
kotlin -cp "/tmp/studyflow-replay.jar:$SERIALIZATION_CP" ReplayKt /tmp/studyflow-desktop-cases.json
bun x vite build --config vite.android.config.ts
gradle -p android :app:compileDebugKotlin
```

For actual Windows/Android, follow the device steps in section 3 after A/B/E approve a disposable verified build and C authorizes the test route. Use existing approved artifact or private test build pinned to verified SHA, not production distribution. AGENTS.md keeps Windows installer workflow manual and only when explicitly requested; none triggered here. The device acceptance requires actual close/restart, offline/online, account switch, revoke and physical transfer, not a browser harness.

## 6. Dev A next decisions and release disposition

1. B + E: finish native enrollment/verified shell entry, exact Calendar native scoped wrappers and target authorization, invalidate before leave; prove single owner transaction for schedule/link/outbox/receipt/reminders and verified readback (including disk/CAS failure).
2. E + D integration: route all mutation callers through shared validated service, version recurring templates and tombstones, capture actual timer pauses; check exact History routing and persisted zone in installed build.
3. C + A/Neon: verify paired delta delivery/replay, no echo, no unauthorized route, Android task/goal/history/hourly/Today/widget and ownership transfer. Keep disabled candidate schemas and Calendar expansion off.
4. A: rerun source and browser suites at chosen latest SHA; resolve prior Windows bootstrap/close-reopen failure; record installed Windows and Android evidence for A07/A09, then authorized disposable A08 live provider proof. Review all 17 tracker rows and keep each unverified item open. No user data, production activation or release until appropriate gates pass.

**Final status:** source-level implementation completed and evidence preserved; 17/17 reviewed, 17/17 remain open for complete acceptance. A07/A08/A09 each have positive automated evidence, not end-to-end release sign-off. No new live service, permission, migration, installer, or release was requested or performed. Preserve owner databases, checkpoints, pending receipts/operations and later edits; if rollback is needed, stop writers and revert only the affected code with owner-safe recovery review. Reviewer decision belongs to Dev A.
