# Verification and handoff

## Local setup

Use a fresh checkout of the assigned remote branch. Read its issue before starting. Fetch the archived refs only when needed. Use Node 24, Bun 1.4.5 and locked dependencies. Run from the root in Bash.

```sh
git fetch origin --tags
git status -sb
git branch --show-current
bun install --frozen-lockfile
npm ci --prefix .studyflow-preview
node --test scripts/next/ownership.test.mjs
bun run lint
npm run check --prefix .studyflow-preview
node offline/prepare.mjs
node offline/pip-check.mjs
bun run build:offline
```

The Windows Offline entry uses .studyflow-preview/src. Android uses android/web/standalone.tsx and src/mobile/standalone. Editing only the connected root UI will miss the desktop app. Use Playwright or playwright-core in a disposable external directory. Set PIP_DRIVER to the absolute module directory with index.mjs and PIP_CHROMIUM to a working Chromium executable. Never use a personal browser profile. Count skipped tests separately.

## Pip and interface

```sh
test -f "$PIP_DRIVER/index.mjs" && test -x "$PIP_CHROMIUM"
node --test --test-concurrency=1 tests/pip/*/*.test.mjs .studyflow-preview/src/assistant/intelligence/*/*.test.mjs .studyflow-preview/src/assistant/scheduling/*.test.mjs
node offline/pip-learning.cjs
cargo test --locked --manifest-path src-tauri/Cargo.toml -p studyflow-storage -p studyflow-assistant
```

At ab257ee the mounted Pip and scheduling suite ran 249 cases without skips. Keep all behavior covered. Run new tests as well. Verify temporary and ordinary chat, context redraw, review and restart through both entry points. Native Windows checks cover IPC, stale events, credential boundaries, tray, capture and mixed-DPI behavior on synthetic screens. No live API calls.

## Motion and reliability

```sh
(cd .studyflow-preview && node --import tsx --test dashboard.test.mjs reminders.test.ts)
node --import tsx --test tests/lan/{live-focus,history-corrections}.test.ts src/mobile/standalone/*.test.ts
node node_modules/vite/bin/vite.js build --config vite.android.config.ts
python3 -m http.server 4182 --bind 127.0.0.1 --directory android/build/web
```

Leave this server running only for these checks. From another shell in the same checkout with the driver variables set, run the relevant cases.

```sh
export PHONE_URL=http://127.0.0.1:4182/ QA_PORT=4182
export CHROME="$PIP_CHROMIUM" CHROMIUM="$PIP_CHROMIUM" PLAYWRIGHT_CORE="$PIP_DRIVER/index.mjs"
node tests/standalone/focus-saver.cjs
node tests/standalone/layout.cjs
node tests/mobile/perf/transitions.mjs
```

Record original failures before changing a baseline. Follow [paired verification](../../tests/lan/VERIFY.md) for changes to synchronization. Keep the installed Windows/Android, emulated, browser and simulated storage results distinct.

## Before each push

```sh
git fetch origin
git diff --check origin/integration/next...HEAD
git status -sb
node scripts/next/ownership.mjs
```

The last command checks committed paths against the merge base. Review uncommitted files separately. Never push files outside your assignment. The PR workflow checks the base branch's map. It flags scope violations and incorrect PR targets. CODEOWNERS requests review. Neither can prevent a direct push by itself.

Open one PR per owner against integration/next. Link the issue with Refs #N. Use the following handoff in your status file and record the final SHA on the issue after the push.

- Status, branch, latest tested commit and base
- User-visible impact and reproduction
- Changed paths, interface dependencies and examples
- Checks, environment, pass/fail/skip counts and evidence
- Remaining risks, rollback and next action

## Single release decision

Record all four heads, integrated SHA and main base on #149. Run the common checks, new tests, all affected regression suites and browser scenarios on the integrated checkout. Check a real Windows cold start, notification permissions, shortcut conflicts, backup restore and restart. Verify Android offline upgrade, screensaver and killed-process recovery. Pair the actual builds and repeat the mixed review during a phone edit. Check focus time, one receipt per action, empty cancelled requests, reduced motion and accessibility. Redact all logs. A missing device test remains open. Stop promotion for data loss, unexpected disclosure, false save, lost Study Tools access, stale approval, unsupported marks, a failed upgrade or a missing required workstream.

The owner can apply [the main ruleset](main-rules.json) once with an administration-enabled GitHub CLI after checking existing rules. It restricts updates, deletion and force pushes to the repository admin role. This personal repository had one admin when prepared. Only use the owner identity for owner or designated coordinator actions. Check the effective rules after creating it. Never pass credentials in issue text.

```sh
gh api repos/gaganaweerakoon/StudyFlow/rulesets
gh api --method POST repos/gaganaweerakoon/StudyFlow/rulesets --input docs/next/main-rules.json
gh api repos/gaganaweerakoon/StudyFlow/rules/branches/main
```
