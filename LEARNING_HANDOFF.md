# StudyFlow Learning · agent handoff

## Start here

Use the GitHub branch `preview/shadcn-learning` and work in `.studyflow-preview/`. The Learning redesign covers all five pages. The next step is owner review of the existing private Site and follow-up on annotations. No production rollout was requested.

- GitHub code checkpoint [a4082f8](https://github.com/gaganaweerakoon/StudyFlow/commit/a4082f8b20fcbfffea61607f6e420fd74400f424) includes 16 updates after `083ba81`. The handoff is a separate documentation commit. Check the current branch tip before starting.
- Private review checkpoint is version 28. The code checkpoint has 536 preview files and tree `9f6c7a3c41a2e1cda73a674959ec86d35bed98f1`. At handoff all shared files matched. GitHub has its own ignore rules and excludes the Site hosting manifest. The owner has the project identifier and link separately.
- Read root `AGENTS.md` and the latest owner instructions. This checkpoint was explicitly authorized for GitHub. The owner prefers subsequent design iterations on the same private Site and previously paused GitHub pushes between reviews. Keep that workflow unless the owner directs otherwise.
- Keep the root application, main, desktop storage, Android, installers and release workflows unchanged. The browser copy is isolated. No merge, pull request or installer is part of this checkpoint.

## Run and verify

Use Node 24 and npm 11. In a fresh checkout run the following.

```sh
git clone --branch preview/shadcn-learning --single-branch https://github.com/gaganaweerakoon/StudyFlow.git studyflow-learning
cd studyflow-learning
git status --short --branch
git rev-parse HEAD HEAD:.studyflow-preview
cd .studyflow-preview
npm ci
npm run check
node --test dashboard.test.mjs
npm run build
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open the Vite URL and append `#subjects`, `#notes`, `#flashcards`, `#practice` or `#exams`. Subject detail accepts `#subjects/<encoded subject ID>`. The entry point is `src/main.tsx`. Preserve the Vite Sites mode and offline edition flag.

In another terminal in the same preview directory, run the browser suite against the running server. Playwright is external to the preview lockfile. Skip the first two commands if Playwright and Chromium are provided by the environment. For a system browser set `CHROMIUM_PATH` to its executable.

```sh
npm install --no-save --package-lock=false playwright
npx playwright install chromium
PREVIEW_PORT=5173 node --test --test-reporter=tap learning.browser.mjs
```

Each test uses disposable browser storage. Never clear the owner's profile. `src/siteMode.ts` stores the workspace in IndexedDB database `studyflow-sites-workspace`, store `snapshots`, key `workspace`. `src/sample.ts` seeds a fresh profile. The local and hosted origins can have different records.

## What changed and where

All source paths in this section are under `.studyflow-preview/src/`. Views live in `components/views/`.

| Area | Checkpoint | Details to preserve |
| --- | --- | --- |
| Subjects and Chapters | `e940219` | `SubjectsView.tsx` and `components/subjects/SyllabusWorkspace.tsx` share the hierarchical table. One heading row, subjects and units collapsed initially, inline expansion, numbered topics, status, confidence, filters and sorting. Keep the main grid choice separate from syllabus detail. Stats open on the right. |
| Notes | `f1dbbb1` | `NotesView.tsx` and `components/notes/NoteLibrary.tsx` share previews and filters with subject notes. Filtering leaves the open editor intact. Mobile separates library and document. Long notes open in Read. Files and insertion forms use dialogs. `NoteRibbon.tsx` and `noteEditorLogic.ts` support up to 200 data rows and 50 columns plus a header. |
| Flashcards | `3fd1d50` | `FlashcardsView.tsx` has expandable decks, question disclosure shared with `components/subjects/SubjectPanels.tsx`, due-only study, export and organization menus, note generation and stats drawers. Preserve scheduling, grading and import/export semantics. |
| Practice Tests | `a4082f8` | `PracticeTestsView.tsx` has searchable test rows, generation and attempt history drawers. Expiry stops the timer and leaves submission to the student. Score-only attempts may lack a review. |
| Exams | `a4082f8` | `ExamsView.tsx` has filtered agenda rows, exam details and a four-week calendar with navigation and a jump to the selected exam. Multiple exams on the same day cycle on repeated clicks. Topic position is not evidence of review. |

## Shared UI and data

- Reuse the full-name subject buttons, colored Lucide icons, monospace counts and right-aligned search in `ResourceSubjects` in `components/syllabus/SyllabusResourceBrowser.tsx`. Flashcards, Practice Tests and Exams use it. At narrow widths subjects scroll horizontally beside search. The Chapters reference uses `.chapter-tools`. Avoid abbreviated subject tabs here.
- Use shadcn/ui, Radix, `components/work/Controls.tsx`, `work.css` and `components/learning.css`. Check `views/flashcards.css` for shared library and drawer styles and `views/assessments.css` for assessment layouts. Check the Pip launcher and scroll area at the top and bottom of each page.
- Preserve theme accents, opaque menus, readable Sinhala and English titles, compact controls and keyboard focus. `src/numericLabels.ts` handles standalone numbers. The preview lockfile includes TanStack Table and Noto Sans Sinhala.
- Use `context/AppContext.tsx` for mutations and `utils/syllabusHierarchy.ts` for links. Keep IDs and history stable. Check `confidenceSet` before treating a default confidence value as an assessment.

## Review and deployment

1. Compare GitHub HEAD and the current private Site source with the checkpoint. Reconcile any later edits before copying files. The Site root corresponds to GitHub's preview directory. Each has its own Git history.
2. For a Site update use the current Sites skill, check the existing project and owner-only audience, and mirror only reviewed files. Keep `.openai/hosting.json`, credentials, private links, local data and build output out of GitHub. Keep its hosting target `dist` on the Site.
3. Run the checks above, inspect representative desktop and phone layouts, and verify the new deployment and access settings. A GitHub push alone does not deploy the Site. For authorized pushes, stage named paths, inspect the staged diff and push only the preview branch without force.
4. Check light and dark themes, long Sinhala titles, empty lists, Escape and keyboard focus, reloads, imported documents, multiple exams on one day and narrow screens. The browser suite does not validate native PDF processing, live AI generation, sync, Windows behavior, SQLite, signing or updates.

## Verification at handoff

A clean npm install, TypeScript check, Vite build, 4 dashboard tests and 20 Chromium browser tests passed. The suite covered navigation, progress, sorting, full-height scrolling, editing and reloads, flashcard imports and ratings, quiz timing and submission, and exam changes. Vite warned about chunks above 500 kB. The largest bundle was about 2.92 MB minified. Native and live service checks remain open.

## Workspace decisions to preserve

- Dashboard retains the original card positions, customization and graph footprint. Bold numeric stats, original focus colors, compact image-free timer, no cycle strip, improved Pip and task rows. Daily uses 24 hourly points with smooth planned/actual lines, minutes, tooltips and an explicit total-only note for untimed records. Weekly and Monthly remain unchanged. Keep the timer credit and duplicate protection in workspaceMetrics, focusCredits and hourBuckets.
- Planner preserves Day, Week, Month and Agenda. Day/Week fit all 24 hours initially. Ctrl + wheel zooms, plain scrolling pans, middle-click or 0 restores fit. Keep the collapsible right rail with calendar, subjects and tasks, plus narrow-screen Tools.
- Focus Timer retains Scheduled, Pomodoro and Custom. New Custom defaults to one hour and zero minutes. The activity field clears on focus, retains its fallback when blank, and keeps linked tasks. Preserve Up next, history and break controls.
- Tasks retains selection checkboxes, List/Board/Calendar, bulk actions, drawer, equal-height calendar cards and three-line titles. Complete task opens a confirmation with Enter and Escape. Creation permits unassigned subjects, blank estimates, optional links and subtasks, plus a custom date popup. Browser resourceUrl support is not evidence of desktop backup compatibility.
- Goals retains compact equal-height cards per row, no colored top bars, separated list rows, milestones, Analytics jump, and a searchable multi-select task picker. Keep the sidebar's search shortcut, group order, counts, active indicator, collapse, weekly plan, account controls and mobile drawer.
