# StudyFlow · Learning handoff

**Start here.** Work on branch `preview/shadcn-learning` in `.studyflow-preview/`. This is an isolated browser copy of the Workspace redesign. The repository root is the original app. The user wants the next UI review on the existing private ChatGPT Site. Keep production, main, releases, signed updates, SQLite, Tauri and the Android client untouched. Do not open a PR, merge, generate an installer, or change Site access as part of this handoff.

## First hour

1. Read root `AGENTS.md`, this file and `.studyflow-preview/README.md`. Check for newer branch and private Site changes before writing. The private Site identifier and URL travel in the owner's transfer message, outside this public repository.
2. Run the browser copy. Use **Learning → Subjects** in the sidebar. Document current interactions before restyling. Start with subject overview and detail, including syllabus controls. Continue through Notes, Flashcards, Practice Tests and Exams in that order unless the owner redirects.
3. Preserve each view's structure and user actions. Iterate the UI with working interactions. For each completed change run checks, commit separately and push to the review branch. Review in the existing private Site. Report the link, what changed, tests and outstanding gaps. Wait for explicit approval before any production work.

### Baseline and local launch

- Desktop reference and branch parent — `66d382eb1c19b76509c9049a9903342b9a56915c`.
- Sanitized browser checkpoint — `7a2b52c1b5915d71b46c7e7cd8b5c3bb78b376af`. The 519 tracked preview files form Git tree `96a5763daf6bcc84b1cff4c7578c80c4d66578c7`.
- Private review baseline — version 18. The public copy omits hosting metadata, substitutes a generic sample name and has its own README and ignore rules. Preserve these differences in both directions. Never copy browser data, profiles, credentials, hosting manifests or private links into GitHub.

Run in a fresh working directory with Node 24 and npm 11. The preview has its own package lock and Vite config. These commands assume a normal development machine with npm registry access.

```sh
git clone --branch preview/shadcn-learning --single-branch https://github.com/gaganaweerakoon/StudyFlow.git studyflow-learning
cd studyflow-learning
git status --short --branch
git rev-parse HEAD
git rev-parse HEAD:.studyflow-preview
cd .studyflow-preview
npm ci
npm run check
node --test dashboard.test.mjs
npm run build
npm run dev -- --host 127.0.0.1
```

Open the URL Vite prints. Use the sidebar for Learning. Only `#planner`, `#focus`, `#tasks` and `#goals` are handled by `PreviewEntry` in `src/main.tsx` at this checkpoint. Dashboard is the default. To provide Learning deep links, add an explicit allowlist for the five route IDs below and test cold loads, hash changes and browser back. Do not advertise a hash until it works.

In a restricted ChatGPT environment, use the connected GitHub tools for branch reads and writes if cloning is unavailable. The existing Site source checkout also contains the working browser project. Do not try to run the desktop repository's root scripts as a substitute for the preview.

## Project map

Paths below are relative to `.studyflow-preview/` in GitHub and to the **root** of the separate Sites source checkout.

- `src/main.tsx` mounts the original providers and shell with browser persistence and onboarding disabled. `vite.config.ts` selects the offline edition. The npm scripts pass `--mode sites`. Preserve both flags.
- `src/siteMode.ts` uses IndexedDB database `studyflow-sites-workspace`, store `snapshots`, key `workspace`. `src/sample.ts` seeds only a new workspace and aligns sample goal links. Changes persist per browser origin. A fresh profile and a deployed preview can show different data. Test on disposable data. Never clear the owner's storage or replace existing snapshots with demo rows.
- `src/components/shell/StudyFlowShell.tsx` switches routes. `Sidebar.tsx`, `sidebar.css`, `QuickModals.tsx` and `CommandPalette.tsx` handle navigation and shared entry points. Preserve deep links from other views and keyboard shortcuts.
- `src/context/AppContext.tsx` owns app state and mutations. Check `src/types/studyflow.ts`, `src/domain/workspaceTypes.ts`, `src/utils/studyLogic.ts` and `src/utils/syllabusHierarchy.ts` before changing UI. Keep existing IDs, relationships, scheduling, grading, persistence and history. Avoid parallel data stores.
- React 19, TypeScript, Vite 7, Tailwind 4, shadcn/ui, Radix, Lucide and Recharts. Reuse `src/components/ui/` for Button, Card, Badge, Checkbox, Progress, Popover, Tabs and Chart. Check `components.json` and `src/lib/utils.ts`. `src/components/work/Controls.tsx` provides WorkHeader, Modes, Finder, ChoiceSelect, SubjectTag and WorkDialog. Inspect `work.css` for the scoped styles. Use a native modal or a correctly scoped portal for overlays inside a dialog. Restore focus on dismissal.
- Theme and density tokens live in `src/index.css`. Use the active accent and surface variables, tabular or monospace numbers, restrained typography and consistent focus rings. Keep Sinhala and English labels readable, allow wrapping or provide full accessible titles. Avoid decorative banners, colored card caps, background imagery, excessive borders and blank space. Use `quiet-scroll` plus `revealScroll` from `src/components/ui/quietScroll.ts` for stable, auto-hiding scrollbars.

## Learning work queue

These views already exist and still need the Learning redesign. Inventory every menu, form, empty state and shortcut in the source. Use the checklist to drive parity testing.

| Route and view under src/components/views | Behaviors to retain and test |
| --- | --- |
| `subjects` · SubjectsView.tsx | Grid/list, active and archived filters, subject identity and grades, details and tabs, units, chapters, topics, difficulty and completion, edit/archive/restore, syllabus import and progress. Check linked resources and totals after changes. |
| `notes` · NotesView.tsx | Folder tree, selection, search, editing and preview modes, ribbon, distraction-free view, autosave, Markdown/math, drawing and ink, PDF/resources side panel, attachments, imports, syllabus links and assistant entry points. Check NoteFolderTree, components/notes, src/notes and desktop capability guards. Test reload and switching notes during edits. |
| `flashcards` · FlashcardsView.tsx | Deck organization, syllabus filters, study and intelligence tabs, due counts, hints, flip, ratings, review progress, session completion, imports with preview, TSV export and micro-reviews. Verify rating changes survive reload. |
| `practice` · PracticeTestsView.tsx | Quiz organization and syllabus links, generation entry, navigation, answer types, countdown and expiry, submit confirmation, grading/error recovery, results, previous attempts and deletion. Ensure one submit creates one attempt. |
| `exams` · ExamsView.tsx | Add/edit and selection, dates, times, venues, countdown, syllabus import, preparation progress and assistant actions. Verify Dashboard exam summaries after edits. |

Shared surfaces include `src/components/syllabus/SyllabusLinkPicker.tsx`, `SyllabusResourceBrowser.tsx`, `src/notes/SyllabusImport.tsx`, `SyllabusDeepImportModal.tsx`, `StudyGeneration.tsx`, `src/components/DeleteStudyItem.tsx` and the creation forms in `QuickModals.tsx`. Check cross-view effects before modifying them. Keep unsupported native or online features honest. The Site does not validate Windows file APIs, SQLite, native PDF workflows, signed updates, floating windows, real online AI or account sync. Keep existing guards. Do not introduce cloud requirements, authentication or keys.

## Workspace decisions to preserve

- Dashboard retains the original card positions, customization and graph footprint. Bold numeric stats, original focus colors, compact image-free timer, no cycle strip, improved Pip and task rows. Daily uses 24 hourly points with smooth planned/actual lines, minutes, tooltips and an explicit total-only note for untimed records. Weekly and Monthly remain unchanged. Keep the timer credit and duplicate protection in workspaceMetrics, focusCredits and hourBuckets.
- Planner preserves Day, Week, Month and Agenda. Day/Week fit all 24 hours initially. Ctrl + wheel zooms, plain scrolling pans, middle-click or 0 restores fit. Keep the collapsible right rail with calendar, subjects and tasks, plus narrow-screen Tools.
- Focus Timer retains Scheduled, Pomodoro and Custom. New Custom defaults to one hour and zero minutes. The activity field clears on focus, retains its fallback when blank, and keeps linked tasks. Preserve Up next, history and break controls.
- Tasks retains selection checkboxes, List/Board/Calendar, bulk actions, drawer, equal-height calendar cards and three-line titles. Complete task opens a confirmation with Enter and Escape. Creation permits unassigned subjects, blank estimates, optional links and subtasks, plus a custom date popup. Browser resourceUrl support is not evidence of desktop backup compatibility.
- Goals retains compact equal-height cards per row, no colored top bars, separated list rows, milestones, Analytics jump, and a searchable multi-select task picker. Keep the sidebar's search shortcut, group order, counts, active indicator, collapse, weekly plan, account controls and mobile drawer.

## Updating the existing private ChatGPT Site

GitHub and Sites have separate Git histories. GitHub pushes do **not** deploy the Site. Use the current Sites integration instructions in the agent's environment, including its current helper paths. Do the following only for an authorized review update.

1. Use the project ID from the private handoff. Check Sites capabilities and call `get_site`. Verify title, current URL, version, ownership and audience. Preserve the existing owner-only audience. If the project is newer than v18, compare the live source before applying patches. If access is missing, keep working on the branch and report the access gap. Do not create an unrelated Site or broaden access.
2. Request a fresh `create_source_repository_write_credential` for that project. Open with `node <plugin-root>/scripts/site-workflow.mjs --project-id <project_id>` from a clean Site directory. Use a TTY, wait for the hidden JSON prompt, and send the credential object via stdin only. Opening takes `{"credential": <returned object>}` without an archive path. Retain the complete opening result in memory and work from its returned checkout path. Never log credentials or reuse another agent's session.
3. Reconcile against the checkpoint. Apply only reviewed relative paths from GitHub's `.studyflow-preview/` to the Site root, or mirror only the intended Site edits back to that branch directory. For concurrent changes, use a three-way comparison with the checkpoint. Preserve the Site's own `.openai/hosting.json` and `dist` output setting. Do not copy enclosing folders, Git metadata, runtime files, generated builds, private sample identity or secrets. Do not run a destructive directory sync.
4. If dependencies are missing or inputs changed in the Site checkout, use `node <plugin-root>/scripts/install-dependencies.mjs` there. In managed environments with browser QA available, run `sites-preview start <absolute-site-root> --project-id <project_id>`, inspect the reported local URL, then `sites-preview stop`. Use the current environment's documented preview method if it differs. A localhost URL is only for testing.
5. Run the source helper again from the returned checkout. Provide a fresh valid credential, the complete opening result as `source`, remaining ordered checks and an absolute archive path outside the checkout. The following is a **shape example**. Substitute objects in memory and resolve paths before sending it through stdin.

```json
{
  "credential": "<credential object>",
  "source": "<complete opening result>",
  "commands": [
    ["npm", "run", "check"],
    ["node", "--test", "dashboard.test.mjs"],
    ["node", "<plugin-root>/scripts/build-site.mjs"]
  ],
  "archivePath": "<absolute-output-directory>/studyflow-learning.tar.gz"
}
```

6. The helper prepares Git, runs checks, builds, commits, pushes the Sites source and packages the archive. Wait for completion and retain all output chunks for the final result. For confirmed owner-private access, pass the helper's returned `project_id`, `commit_sha` and unchanged `archive` to `save_version_and_deploy_private`. If unavailable, use `save_site_version` then `deploy_private_site_version` with the saved version. For any access discrepancy, resolve it with the owner before publishing. Poll `get_deployment_status` only while pending, building or publishing. Record successful URL and version privately. A private sign-in wall in another browser is expected. Do not share credentials or make it public.
7. Return the actual private preview URL, exact GitHub branch commit, checks performed and unresolved limitations. A failed deployment should be reported as such. Keep the previous working version available. Roll back only when requested, using the existing project's private version controls.

## Acceptance and Git checklist

- Run the commands above and add targeted tests for each Learning flow. The existing four tests cover dashboard widget continuity, timer wiring, browser entry and hourly splitting. They do not establish Learning parity.
- Exercise light/dark, keyboard-only operation, Escape, Enter, Tab focus, large text, mixed Sinhala/English, long titles, empty lists, errors, cancel paths, 1366×768, 1300×909, narrow widths, expanded and collapsed sidebar. Verify persistence after reload and cross-links from subject to resources. Test local behavior with the network disconnected after loading. Do not promise cold-start offline support from static hosting alone.
- Protect the existing views. Smoke-test time tracking, planner scroll, task confirmation and goal linking. Check bundle sizes before adding packages. The checkpoint build warns about large chunks, including the main bundle around 2.93 MB minified.
- At the repository root, review `git status --short --branch`, `git diff --check` and the staged diff. Stage named files only. Keep the root app, lockfiles and workflows outside the preview unchanged. Commit each completed update and push to `origin preview/shadcn-learning` without force. With the connector, read branch HEAD, base the new tree on it, create a child commit and update only this branch with an expected-head lease. Reconcile any mismatch before retrying.
- The checkpoint passed type checking, four tests and Vite build with the Site's installed lockfile-matched dependencies. A clean offline npm install lacked a cached dependency. Recheck a fresh install in an environment with registry access. Desktop parity and full Learning QA remain open.
