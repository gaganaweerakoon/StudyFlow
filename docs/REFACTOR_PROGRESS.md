# StudyFlow Architecture Refactor — Progress Log

## Original AI Studio implementation report

- **Baseline Commit**: `e34b24398e79227c8b3ed37046598c3894a2c386`
- **Reserved Destination**: `refactor/neon-architecture`
- **Final Report**: `docs/ARCHITECTURE_REFACTOR.md`

## Completed Milestones
1. **Baseline Archive Reconstruction**: Reconstructed `baseline-archive/part00.txt`–`part21.txt`, verified ZIP SHA-256 (`ab692033e9e4b8a5b24ea070bc99e4d3e7a71d839331bbe6a736b33bedfcf5bf`) and `1,108/1,108` manifest file hashes, restored all 107 omitted files + `.env.example`, and removed transfer/temp directories.
2. **Zero Dependency Cycles & Leaf Domain Layer**: Extracted `src/domain/*`, `src/achievements/types.ts`, `src/integrations/googleCalendar/nativeTypes.ts`, `src/assistant/{attachmentTypes,editTypes}.ts`; verified **Tarjan SCC count: 0** across `src/`, `server/`, `dev/connected/`, `contracts/`, and `android/web/`.
3. **Six Defects Remediated + Synthetic E2E**: Implemented fixes and regression tests in `tests/refactor-regressions.test.ts` (all 6 observed defects + `9,000s pending -> restart -> backup -> restore -> 9,900s` E2E + `offlineAchievements` decoupling).
4. **Explicit Offline Architecture**: Eliminated text-based source rewriting; promoted Offline modules to `src/`, added `index.offline.html`, `vite.offline.config.ts`, `src/main.offline.tsx`, `src/OfflineApp.tsx`, `src/firebase/offlineAuth.ts`, `src-tauri/tauri.offline.conf.json`, `src-tauri/src/offline_commands.rs`, and Cargo `connected`/`offline` features.
5. **Context & View Decomposition**: Extracted `src/services/workspaceTransactions.ts`, `src/domain/plannerTaskGoalLinks.ts`, `src/assistant/{pipHistoryStore,pipReceipts}.ts`, `src/assistant/components/PipChatPrimitives.tsx`, `src/components/planner/plannerHelpers.ts`, `src/components/goals/goalViewMeta.ts`, and `src/components/subjects/subjectHelpers.ts`, covered by `tests/refactor-architecture.test.ts`.
6. **Native, Server, Android & Connected Audit**: Verified zero cycles and passing tests across `contracts/` + `dev/connected/` (16/16) and `server/` (105/105 excluding emulator test); hardened `src-tauri/storage/src/offline_backup.rs` for Defect 1 parity.
7. **Full Build, Test & Browser Verification**:
   - `npm run lint`: PASS (0 errors)
   - `src/` + `tests/` suite: 690 pass, 0 fail (1 pre-existing skipped)
   - `offline/` suite: 46/46 pass
   - `contracts/` + `dev/connected/`: 16/16 pass
   - `server/` (non-emulator): 105/105 pass
   - Builds: Connected (`npm run build`), Offline (`npm run build:offline`), Android web (`vite.android.config.ts`), and disposable `/tmp` Offline check all PASS.
   - Real headless Chromium (`playwright-cli`) walkthrough across Landing, Dashboard, Study Planner, Focus Timer, Goals, Subjects, Analytics, AI Assistant, and Settings: PASS (0 console errors, 0 page errors).

## Integration on the refactor branch

The integration preserves the v2.1.1 application identity, signing key, and updater endpoint. The counts above describe the original AI Studio run. The branch adds the following checks and fixes.

- The Offline development server handles the main window and floating timer. The Connected preview shares one HTTP listener with Vite.
- Both SQLite file import and managed restore remove cloud settings. The importer checks the revision again after reading the database.
- The source workflow runs the explicit Offline build for browser checks. A manual source run checks both Windows editions without packaging an installer.
- Release verification reads the Offline Tauri configuration. The installer and publication remain manual.
