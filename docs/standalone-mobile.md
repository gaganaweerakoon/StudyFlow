# Standalone StudyFlow

Use the production web build at `/mobile` or assemble the regular Android app. The browser needs one successful online load from HTTPS or localhost to cache its shell. Android packages the shell, typefaces, math renderer and PDF worker. Neither entry opens a desktop workspace. Do not set the connected pilot property.

## Screen and action checklist

| Destination | What to check |
| --- | --- |
| Today | Empty quick focus, active task, next session, resume timer, add task, agenda, overdue work and daily totals |
| Plan | Day, week and month agendas, previous and next, today, date picker, date drill-down, exams and session creation |
| Tasks | Search, status and subject filters, duration, priority, details, date and time, daily and weekly repeats, goal link, edit one occurrence, complete, reopen, start or delete |
| Goals | Deadlines, linked tasks, milestones, completion totals, edit, remove and delete |
| Subjects | Accent, syllabus topics, progress, linked tasks, edit and delete |
| Exams | Date, time, room, result, planner link, edit and delete |
| Focus | Custom or planned interval, pause, resume, break, overtime, return bar, discard or finish with optional task completion |
| Focus history | Empty list, session details, title, date, seconds, subject, quality rating and delete |
| Study | Jump to tools, unfinished work and due count |
| Notes | Search, folder and subject, persistent draft, write and preview Markdown and equations, read, edit or delete. Attach local PDF, PNG, JPEG, WebP or text up to 20 MiB per file. Page, zoom, pan, draw, highlight, undo and remove |
| Flashcards | Create deck, search and edit cards, hint, reveal, four ratings, due date, completion and deletion |
| Practice tests | Create and edit short-answer or choice questions, save answers, resume, submit, score, explanation and review |
| Analytics | Through date, 7/14/30 days, subject filter, daily values, expand sessions and jump to history |
| Achievements | Six local milestones with counts and earned state |
| Pip | Local conversations, agenda, focus summary, proposed task, Apply or Dismiss, delete. Online generation is unavailable |
| Settings | Nine themes, font size, break length, export, validate and review a restore, cancel, confirm replacement, double-confirm erase |
| Updates & About | Browser explanation or installed build details and manual Android check. See [Android distribution](android-updates.md) |
| Navigation | Labeled tabs, Back, unsaved forms, scroll and filter restoration, IME, narrow and landscape layout, reduced motion, errors, storage denial and retry |

## Data boundaries

The phone uses a separate versioned IndexedDB workspace per installation or browser origin. Initial creation copies the prior phone plan, supported preferences and explicitly standalone focus records. Existing storage keys are preserved. Erasing the new workspace does not erase previous keys or external backups. The phone JSON export includes private conversations and attachments and is unencrypted. Restore replaces the standalone workspace after review. It does not import desktop databases.

Focus time uses wall-clock timestamps, excludes pauses and breaks and continues past the target until explicitly finished. The history day is the local completion date. On Android, Settings can opt into inexact notifications for upcoming timed sessions, focus targets and breaks. Notifications require Android’s permission and may arrive late. StudyFlow keeps private titles off notifications. Pausing, completing or discarding the timer clears its reminder. Backup restore does not change your device’s reminder opt-in. Repeats create up to 52 occurrences at a time. Local practice grading compares trimmed, case-insensitive exact answers. A draft note, test answers and card ratings are saved locally. Save other editor forms before leaving or closing Android.

## Reproduce the checks

Use a disposable profile and synthetic data. Run these commands from the repository root with Bun, Node 24, JDK 17, Gradle 8.11.1 and Android SDK 35 available.

```sh
bun install --frozen-lockfile
bun run lint
bun run build
bunx vite build --config vite.android.config.ts
gradle -p android :app:assembleDebug
node --import tsx --test --test-concurrency=3 src/mobile/*.test.ts src/mobile/standalone/*.test.ts src/utils/*.test.ts src/companion/*.test.ts src/notes/*.test.ts tests/*.test.ts src/portableStudyBackup*.test.ts server/companion/relay.test.mjs
```

Serve `dist` on loopback port 4173 with an SPA fallback for /mobile. Serve `android/build/web` on loopback port 4174. Use JavaScript MIME types for .mjs. Provide Playwright through PIP_DRIVER (absolute module path) and the Chromium executable through CHROME. Optionally point SHOTS at an existing directory. Each run uses a disposable Chromium context.

```sh
node tests/standalone/workflows.cjs
PHONE_URL=http://127.0.0.1:4174/ node tests/standalone/workflows.cjs
node tests/standalone/host.cjs
node tests/standalone/persistence.cjs
node tests/standalone/layout.cjs
```

The first run disconnects Chromium after the service worker takes control. The second serves the Android assets to Chromium. The host test simulates Android installation metadata and the Play handoff, checks input guards, restore and storage errors and verifies the request destinations. The persistence suite reopens the Android web entry, checks competing windows and uses a simulated notification bridge. The layout sweep measures 25 screens or states at five viewport sizes in two theme and text configurations.

Separately install the debug APK on an Android test device, enable airplane mode, cold-launch and repeat the workflows. Exercise the real IME, system Back, document picker, screen lock, process restart and update UI. Check the Android package identity and version code. A browser pass cannot establish these native results.

## Pair Windows and Android

Open **Settings → Mobile Companion** on Windows and select **Pair phone**. With both devices on the same Wi-Fi or hotspot, open **Windows companion** in Android Settings and select **Scan Windows QR code**. Back on Windows, select **Allow phone** for the device you just scanned with. No second code needs to be entered or compared; the QR invitation is single-use and expires.

Select **Pair & import** on the phone. The import checks the Windows records and attachments, saves and verifies a recovery copy of the phone workspace, then replaces the phone’s study records. This clears any previous phone timer and draft. Windows data stays unchanged. Keep both apps open until the import finishes.

While connected, saved study records and Focus controls sync automatically. Start a session from either device, pause it, take a break or finish it from the other device. Windows runs the shared timer and records the session once. Standalone phone timers remain local while offline. Reopening the phone app refreshes the Windows timer. Preferences, credentials and private conversations stay on their original device.

On reconnection, Windows changes flow to the phone. Use **Review offline changes** on Windows to accept the phone’s changes, keep the PC data or review individual changes. Select **Apply changes** to save the decision. Conflicting edits and changes with unresolved dependencies stay pending until resolved. No per-record decisions appear on the phone.
