# StudyFlow Architecture Refactor

- **Baseline**: `gaganaweerakoon/StudyFlow` commit `e34b24398e79227c8b3ed37046598c3894a2c386`
- **Reserved Destination Branch**: `refactor/neon-architecture`
- **Working Copy**: Isolated workspace at `/app/applet` (no remote writes, no deployments, no signing key changes, no service provisioning)

## Running the integrated branch

Use `bun install --frozen-lockfile` and `bun run lint` from the repository root. Run `bun run dev` for the Connected preview. For Offline, use `bun run dev:offline` with the Tauri host and the Offline Cargo feature. The browser alone cannot load the native SQLite workspace.

Run `node offline/prepare.mjs` and `node offline/pip-check.mjs` to verify the edition boundaries. Use `bun run build:offline` for Offline or `bun run build` for Connected. Both write to `dist/`, so build them sequentially. The Android web build uses `bun x vite build --config vite.android.config.ts`.

The inventory and results below describe Neon's original AI Studio workspace before integration. See `REFACTOR_PROGRESS.md` for the additional branch changes.

## 1. Baseline Reconstruction & File Counts

AI Studio's initial GitHub import omitted 104 files. The complete original branch archive (`baseline-archive/part00.txt`–`part21.txt`) was reconstructed outside tracked source:

- **Reconstructed Archive SHA-256**: `ab692033e9e4b8a5b24ea070bc99e4d3e7a71d839331bbe6a736b33bedfcf5bf` (exact match)
- **Verified Manifest Hashes**: `1,108 / 1,108` files matched `manifest.files` in `/tmp/studyflow-baseline/tree`
- **Restored Omitted Files**: `107` missing files + `.env.example` restored into `/app/applet` before refactoring
- **Transfer Cleanup**: `baseline-archive/`, `/tmp/studyflow-baseline`, and `.playwright-cli/` removed prior to final delivery
- **Final Repository Delta vs. Verified 1,108-File Baseline**: `47` added, `79` modified, `0` deleted (`1,155` tracked repository files)

## 2. Architecture Map & Dependency Boundaries

All cross-feature circular dependencies were eliminated across the codebase (**Tarjan SCC count: 0** across `src/` [331 files], `server/` [32 files], `dev/connected/` [11 files], `contracts/` [3 files], and `android/web/` [2 files]).

```
src/
├── domain/                       # Pure, side-effect-free leaf domain layer (no React, no I/O)
│   ├── dateTime.ts               # Zoned calendar dates (localDay), Asia/Colombo & IANA helpers
│   ├── canonicalJson.ts          # Deterministic JSON serialization for digests & comparisons
│   ├── capabilities.ts           # Edition & feature capability flags (connected vs. offline)
│   ├── workspaceTypes.ts         # Canonical domain & snapshot types barrel
│   ├── persistenceTypes.ts       # Storage adapter & CAS revision contracts
│   ├── workspaceValidation.ts    # Strict schema validation (subjects/chapters, focusClock/timer)
│   ├── workspaceHydration.ts     # Safe snapshot migration & default hydration
│   ├── focusLifecycle.ts         # Wall-clock focus math, midnight splitting, pause preservation
│   └── plannerTaskGoalLinks.ts   # Exact ID linking, milestone sync, deletion unlinking
├── services/                     # Application coordination services (framework-agnostic)
│   └── workspaceTransactions.ts  # Serialized CAS transaction queue & write-fence enforcement
├── firebase/
│   ├── AuthContext.tsx           # Connected edition Firebase Auth provider
│   └── offlineAuth.ts            # Zero-Firebase structural Auth adapter for Offline builds
├── desktop/ & storage/           # Platform adapters (SQLite v1/v2 import, CAS save, verify, backup)
├── assistant/                    # Pip AI feature module
│   ├── attachmentTypes.ts / editTypes.ts  # Leaf types breaking assistant <-> context cycles
│   ├── pipHistoryStore.ts        # Conversation & companion storage, retention, save-gate notices
│   ├── pipReceipts.ts            # Applied action link dedupe & durable note receipt verification
│   ├── outbound.ts / review.ts   # Explicit capability-gated outbound review (Offline)
│   ├── today/                    # Promoted first-class TodayPanel module
│   ├── recovery/                 # Promoted first-class Recovery planner module
│   ├── localCompanion/           # Promoted first-class LocalPip companion module
│   └── components/PipChatPrimitives.tsx  # Extracted chat UI primitives & status helpers
├── components/                   # Thin React views & view-specific helper modules
│   ├── shell/StudyFlowShell.tsx  # Shared app shell parameterized by edition capabilities
│   ├── planner/plannerHelpers.ts # Planner week/block helpers
│   ├── goals/goalViewMeta.ts     # Goal filter/category/status metadata
│   └── subjects/subjectHelpers.ts# Subject icon/swatch/chapter statistics helpers
├── main.tsx / App.tsx            # Connected entry point
└── main.offline.tsx / OfflineApp.tsx # Explicit Offline entry point (zero source rewriting)

src-tauri/                        # Native desktop (Tauri + Rust + SQLite)
├── Cargo.toml                    # Explicit Cargo features: default = ["connected"], offline = []
├── tauri.conf.json               # Connected desktop identity & updater config
├── tauri.offline.conf.json       # Offline desktop identity, strict CSP, pinned updater pubkey
├── src/main.rs                   # #[cfg(feature = "offline")] command registration & state setup
├── src/offline_commands.rs       # offline_copy & backup_info native commands
├── src/credentials.rs            # Feature-gated Windows Credential Manager namespace
├── storage/src/offline_backup.rs # Hardened backup validation (focusClock.timer & subject.chapters)
└── assistant/src/lib.rs          # Native Gemini diagnostics & retry logic compiled directly
```

### Offline Edition Restructuring
- Replaced all text-based `.ts`/`.tsx`/`.rs`/`tauri.conf.json` source rewriting in `offline/prepare.mjs` with:
  - Explicit Vite config (`vite.offline.config.ts`) injecting `__STUDYFLOW_EDITION__ = 'offline'` and aliasing `AuthContext` to zero-Firebase `src/firebase/offlineAuth.ts`.
  - Explicit HTML/React entries (`index.offline.html`, `src/main.offline.tsx`, `src/OfflineApp.tsx`).
  - Explicit Cargo features (`--no-default-features --features offline`) and `src-tauri/tauri.offline.conf.json`.
  - Non-destructive boundary verifiers (`offline/prepare.mjs` and `offline/pip-check.mjs`).
- Kept recovery, history editing, and periodic timer checkpoints decoupled from `offlineAchievements` via `resolveWorkspaceCapabilities()`.

## 3. Remediated Defects & Regression Tests

All six observed defects plus the synthetic end-to-end persistence scenario are covered in `tests/refactor-regressions.test.ts` and `tests/refactor-architecture.test.ts`:

1. **Defect 1 (Malformed `subjects` / `focusClock`)**: `src/domain/workspaceValidation.ts`, `src/desktop/databaseImport.ts`, `src/domain/workspaceHydration.ts`, and `src-tauri/storage/src/offline_backup.rs` validate or safely migrate missing `chapters` and reject malformed `subjects` without valid `chapters` arrays or `focusClock` without a `timer` object before replacement; accepted databases reopen cleanly.
2. **Defect 2 (Post-commit verification failure)**: `src/services/workspaceTransactions.ts` + `src/desktop/databaseImport.ts` + `src/context/AppContext.tsx` fence subsequent stale writes after a verification failure, preserve safety copies, and never report unchanged data without verified proof.
3. **Defect 3 (`Asia/Colombo` midnight switch)**: `src/companion/focusSwitch.ts` and `src/domain/focusLifecycle.ts` preserve `23:30:00`–`00:30:59` (`3,659s`) across midnight in `Asia/Colombo` as exactly `1,800s` (day 1) + `1,859s` (day 2).
4. **Defect 4 (Task-only edit with pause across midnight)**: `src/utils/studyRecords.ts` and `src/components/focus/StudyRecordEditor.tsx` preserve paused intervals and the `20m / 20m` daily split when only the task label/link is edited on a `23:30:00.456` session (`20m` work, `20m` pause, `20m` work).
5. **Defect 5 (Completed 150-min plan with no logged time)**: `src/utils/workspaceMetrics.ts`, `src/assistant/workspaceContext.ts`, `DashboardView`, `AnalyticsView`, `Sidebar`, and `SubjectsView` report `0` recorded minutes (never inflating recorded time from planned block duration).
6. **Defect 6 (`23:30`–`00:30` live timer today credit & rewards)**: `src/domain/focusLifecycle.ts`, `src/utils/workspaceMetrics.ts`, and `src/utils/rewards.ts` credit today exactly `30` minutes both before and after saving, with idempotent `runId` reward accounting (zero duplicate rewards).
7. **Synthetic E2E Scenario**: Verified `9,000s` pending -> restart -> backup -> restore -> edit to `9,900s` producing strictly one focus record and leaving the pending task unchanged.

## 4. Change Inventory

### Added Files (47)
- **Domain & Services (11)**: `src/domain/{canonicalJson,capabilities,dateTime,focusLifecycle,persistenceTypes,plannerTaskGoalLinks,workspaceHydration,workspaceTypes,workspaceValidation}.ts`, `src/services/workspaceTransactions.ts`, `src/achievements/types.ts`
- **Explicit Offline Entry & Promoted Features (22)**: `index.offline.html`, `vite.offline.config.ts`, `src/main.offline.tsx`, `src/OfflineApp.tsx`, `src/OfflineImport.tsx`, `src/sleep.mjs`, `src/firebase/offlineAuth.ts`, `src/components/shell/StudyFlowShell.tsx`, `src/assistant/{outbound.ts,review.ts,review.css}`, `src/assistant/today/{today.ts,TodayPanel.tsx,today.css}`, `src/assistant/recovery/{lessons.ts,plan.ts,changes.ts,Recovery.tsx}`, `src/assistant/localCompanion/{rules.ts,LocalPip.tsx,local.css}`
- **Decomposed Feature Modules (8)**: `src/assistant/{attachmentTypes.ts,editTypes.ts,pipHistoryStore.ts,pipReceipts.ts}`, `src/assistant/components/PipChatPrimitives.tsx`, `src/components/goals/goalViewMeta.ts`, `src/components/planner/plannerHelpers.ts`, `src/components/subjects/subjectHelpers.ts`
- **Native & Integrations (3)**: `src/integrations/googleCalendar/nativeTypes.ts`, `src-tauri/src/offline_commands.rs`, `src-tauri/tauri.offline.conf.json`
- **Tests & Documentation (4)**: `tests/refactor-regressions.test.ts`, `tests/refactor-architecture.test.ts`, `docs/ARCHITECTURE_REFACTOR.md`, `docs/REFACTOR_PROGRESS.md`

### Key Modified Files (79)
- **Core Contexts & Views**: `src/context/AppContext.tsx`, `src/assistant/AssistantContext.tsx`, `src/assistant/AssistantChat.tsx`, `src/assistant/AssistantSettings.tsx`, `src/assistant/CompanionInbox.tsx`, `src/assistant/FloatingAssistant.tsx`, `src/components/views/{DashboardView,PlannerView,GoalsView,SubjectsView,TasksView,AnalyticsView,FlashcardsView,SettingsView}.tsx`, `src/components/shell/{QuickModals,Sidebar}.tsx`, `src/components/focus/StudyRecordEditor.tsx`, `src/App.tsx`
- **Domain/Metrics/Storage/Companion Consumers**: `src/utils/{workspaceMetrics,focusTimerLogic,studyRecords,rewards,calendarLayout,flashcardReviewHistory,focusOverlay,goalFilters,srsIntelligence}.ts`, `src/companion/{focusSwitch,focusSwitchCommit,offlineFocus}.ts`, `src/desktop/{databaseImport,DatabaseImportModal,GoogleAccount,legacy,storage,wipeWorkspace,workspaceHost}.ts`, `src/assistant/{workspaceContext,workspaceDiagnostics,workspaceEdit,calendarMoveProposal,companion,completedTaskReview,documentAttachments,goalTaskLinkProposal,historyEdit,pdfNoteContinuation,pipFocusStart,seriesSubjectProposal}.ts`, `src/achievements/{catalogue,evidence,ledger}.ts`, `src/integrations/googleCalendar/{eventId,nativeOutbox,projector,publisher}.ts`, `src/integrations/googleDrive/{serializer,types}.ts`, `src/localRecovery.ts`, `src/portableStudyBackup.ts`, `src/portableStudyBackupV2.ts`, `src/siteMode.ts`, `src/notes/localPdfOperatorCompatibility.ts`
- **Offline Tooling, Workflows & Native**: `package.json`, `.github/workflows/studyflow-offline.yml`, `offline/{prepare,pip-check}.mjs`, `offline/features/**/*.test.mjs` (6 suites), `src-tauri/Cargo.toml`, `src-tauri/src/{main,credentials}.rs`, `src-tauri/assistant/src/lib.rs`, `src-tauri/storage/src/offline_backup.rs`

## 5. Verification Results

### Executed & Passed in Container
| Check | Command / Target | Result |
|---|---|---|
| TypeScript Type Check | `npm run lint` (`tsc --noEmit`) | **PASS** (0 errors) |
| Cycle Analysis (Tarjan SCC) | `src/` (331), `server/` (32), `dev/connected/` (11), `contracts/` (3), `android/web/` (2) | **PASS** (0 cycles) |
| App & Refactor Unit/Regression Suite | `node --import tsx --test $(find src tests -maxdepth 4 -name '*.test.ts' \| sort)` | **PASS** (690 pass, 0 fail, 1 pre-existing skipped) |
| Offline Feature & Boundary Suite | `node --import tsx --test $(find offline -name '*.test.mjs' \| sort)` | **PASS** (46/46 pass) |
| Sync Contracts & Connected Suite | `node --import tsx --test $(find contracts dev/connected -name '*.test.mjs' -o -name '*.test.ts' \| sort)` | **PASS** (16/16 pass) |
| Server Test Suite | `node --import tsx --test $(find server -maxdepth 3 \( -name '*.test.mjs' -o -name '*.test.ts' \) ! -name 'emulator.test.mjs' \| sort)` | **PASS** (105/105 pass) |
| Connected Production Build | `npm run build` | **PASS** |
| Offline Production Build | `npm run build:offline` | **PASS** (0 Google Fonts, 0 `signInWithPopup`) |
| Android Web Bundle Build | `npx vite build --config vite.android.config.ts` | **PASS** |
| Disposable Offline Copy Check | `/tmp/studyflow-offline-verify` (`prepare.mjs` + `pip-check.mjs` + `build:offline` + bundle grep) | **PASS** |
| Headless Chromium UI Walkthrough | `playwright-cli` on `http://localhost:3000` (Landing, Dashboard, Study Planner, Focus Timer, Goals, Subjects, Analytics, AI Assistant, Settings) | **PASS** (0 console errors, 0 page errors, visual inspection verified) |

### Unrun Platform-Specific Checks (Toolchains Absent in Container)
The following platform checks could not be executed inside this Linux container and must be run in their respective native environments / CI runners:
1. **Rust / Tauri Native Compilation & Unit Tests** (`cargo`/`rustc` not installed):
   - `cargo test --manifest-path src-tauri/Cargo.toml --workspace`
   - `cargo check --manifest-path src-tauri/Cargo.toml` (connected default feature)
   - `cargo check --manifest-path src-tauri/Cargo.toml --no-default-features --features offline`
   - `cargo test --manifest-path src-tauri/storage/Cargo.toml` (including new `rejects_malformed_focus_clock_and_non_array_subject_chapters`)
   - `cargo test --manifest-path src-tauri/assistant/Cargo.toml`
2. **Windows Desktop Packaging, Signed Updater & UI Smoke Tests** (Windows / NSIS / WebView2 / pywinauto not present):
   - Tauri NSIS builds for Connected (`tauri.conf.json`) and Offline (`tauri.offline.conf.json`)
   - `.github/scripts/windows-installer-smoke.ps1` and signed upgrade verification
3. **Android Native Companion Build & Instrumentation** (Android SDK / Gradle / JVM not installed):
   - `./gradlew :app:testDebugUnitTest :app:assembleDebug` under `android/`
   - `contracts/sync/lan-v1/LanJvmVectorReview.kt` JVM verification
4. **Firebase Emulator Integration Test** (`firebase-admin` / Firestore Emulator not running in container):
   - `node --import tsx --test server/sync/emulator.test.mjs`

## 6. Remaining Risks & Rollback Guidance

### Remaining Risks
- **Native Rust feature compilation**: Although `src-tauri/src/{main,credentials,offline_commands}.rs`, `src-tauri/assistant/src/lib.rs`, and `src-tauri/storage/src/offline_backup.rs` were carefully audited against existing crate APIs and `#[cfg]` boundaries, they have not yet been compiled with `rustc` in this container. Run `cargo check` for both default and `--no-default-features --features offline` on the first Windows/Linux Rust runner before tagging a release.
- **Large Context Files**: `AppContext.tsx` and `AssistantContext.tsx` now delegate transaction serialization, validation, hydration, focus lifecycle, planner-task-goal links, history storage, and receipt logic to pure modules, but remain multi-handler React providers. Further splitting into granular domain providers can be done incrementally without touching the new domain contracts.

### Rollback guidance

Revert the integration commit on a branch and rerun the checks for both editions. Preserve the current SQLite file and its backups before testing an older build.
