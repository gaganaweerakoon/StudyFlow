# StudyFlow

Plan your week, start a timer from a scheduled task, and see how much time you actually studied. **StudyFlow Offline** keeps your workspace in SQLite on your Windows PC. You can use the planner, notes, timer and review tools without an account or an internet connection.

[Download for Windows x64](https://github.com/gaganaweerakoon/StudyFlow/releases/latest) · [Try the web demo](#run-locally) · [Feature tour](#feature-tour) · [Android app](#android-companion) · [Development](#development) · [Roadmap](ROADMAP.md)

![StudyFlow 2.2 dashboard with planned versus actual study time, today’s sessions, and the quick-start focus timer](docs/screenshots/dashboard.jpg)

## Install or update

- **New installation** — Open the [latest release](https://github.com/gaganaweerakoon/StudyFlow/releases/latest) and download the Windows file ending in `_x64-setup.exe`.
- **Already installed** — Open **Settings → Updates & About → Check for updates**. Choose **Download Update**, then **Restart & Update**. StudyFlow verifies the updater signature and saves a safety copy before installation.

The [latest release](https://github.com/gaganaweerakoon/StudyFlow/releases/latest) includes a Tauri updater signature and SHA-256 checksums. The installer and app lack a Windows Authenticode signature, so Windows may show an unknown publisher.

### What's new in 2.5.0

- Add Class blocks and set an optional end date for any repeating block. Leave it blank to continue indefinitely.
- Edit or delete one occurrence, this and future occurrences, or a whole series. Confirm the scope before deleting.
- Ask Pip to schedule classes, change their end dates or remove repeats. Fill in missing timer and planner details in chat.
- Follow Pip’s progress in both chat windows. After this full Windows installation, compatible updates can download only the changes.

### What's new in 2.4.0

- Continue your Pip conversation in a separate window. Press **Alt+P** to select a screen region, open attachments and follow request progress.
- Review a forgotten focus timer when you return. Keep it running or choose when you finished.
- Start Pomodoro with 50 minutes of study and a 10-minute break. StudyFlow remembers your changes and plays longer end chimes.
- Explore the redesigned Achievements page and act on Windows reminders. Launching StudyFlow again brings your existing window forward.

## Feature tour

Screenshots show the StudyFlow 2.2.0 desktop layout in the browser preview, using built-in sample data. Windows-only controls are described in the steps below.

### Plan a week

Drag an unscheduled task into **Study Planner**. Switch between Day, Week, Month and Agenda views, edit recurring sessions, and compare the workload across subjects. Leave **Counts toward study time** off for meals or breaks.

![Study Planner in Week view with color-coded study blocks, a month navigator, and unscheduled tasks](docs/screenshots/planner.jpg)

Use **Subjects** to organize chapters and topics. Track due dates in **Tasks**, link a task to a milestone in **Goals**, and check upcoming deadlines in **Exams**.

![Subjects and Courses showing Chemistry, Physics, and Combined Mathematics with syllabus progress](docs/screenshots/subjects.jpg)

<details>
<summary>Chapter table, goals, and exams</summary>

![Syllabus table with collapsible subjects and chapter progress](docs/screenshots/syllabus.jpg)

![Goals and Targets with progress bars and linked milestones](docs/screenshots/goals.jpg)

![Exams view showing upcoming exams beside the calendar](docs/screenshots/exams.jpg)

</details>

### Record a focus session

Choose **Scheduled** to use the time left in a block, **Pomodoro** for cycles, or **Custom** for a different duration. The floating Windows timer keeps pause and resume controls visible while you work in another app.

![Focus Timer with a scheduled vectors session, timer controls, and today’s sessions](docs/screenshots/focus.jpg)

If StudyFlow closes mid-session, resume from the saved checkpoint or keep the elapsed time. In **Focus Timer → History**, use **Log study time** or **Edit** to correct a record while leaving the linked task open.

### Turn notes into review material

Write Markdown and equations in **Notes**. Use **Split** to compare the source with the rendered page, or switch to **Read** to follow lesson links. Attach PDFs, annotate pages and use the Draw tab for handwritten work.

![Notes workspace with folders, an Atomic structure note, and rendered equations](docs/screenshots/notes.jpg)

Review flashcards with **Again**, **Hard**, **Good** or **Easy**. **Retention Intelligence** estimates recall over the next 14 days and helps you schedule short reviews. Use timed **Practice Tests** to check weak topics.

<details>
<summary>See flashcards and practice tests</summary>

![Flashcards with deck retention, review status, and subject filters](docs/screenshots/flashcards.jpg)

![Practice Tests with subject filters, attempts, and average score](docs/screenshots/practice.jpg)

</details>

### Check progress and earn rewards

**Analytics** compares planned and recorded hours, breaks time down by subject and shows how long your focus sessions lasted. In **Achievements**, inspect the requirements for each tier, pin up to three awards and unlock titles and accessories for Pip.

![Achievements collection showing medal tiers and the requirements for the first milestone](docs/screenshots/achievements.jpg)

<details>
<summary>See the weekly analytics report</summary>

![Weekly analytics with planned and recorded hours, a subject breakdown, and a session length chart](docs/screenshots/analytics.jpg)

</details>

### Study with Pip

Open **AI Assistant → Today** for the current session, upcoming work and verified focus minutes. Expand **Today on this PC** for local check-ins and Planner shortcuts. Press Escape to return to the conversation. Select **Open recording** next to a linked lesson to launch your default browser. This summary uses local records. For online explanations, quiz generation or help with a document, configure a Gemini API key in **Settings → Pip**. Review the selected context before sharing it with Gemini and check proposed changes before applying them.

<details>
<summary>See Pip’s local Today view</summary>

![Pip’s Today panel showing the current study session, planned time, and local study summary](docs/screenshots/pip.jpg)

</details>

### Customize the workspace

Under **Settings → Appearance**, try DM Sans, Plus Jakarta Sans or Lora. JetBrains Mono, Roboto Mono and Source Code Pro are available for the whole interface or just numbers and code. All six fonts work offline. Use the sample timer to check readability as you adjust the size.

**Smart Accent** is off by default. Turn it on in Appearance to follow your current subject. A running or paused focus session takes priority, followed by the subject in view or the current study block. Your chosen accent appears when there’s no active subject. You can also change panel corners, increase text contrast and reduce motion.

![Appearance settings with theme, accent colors, typography, and layout options](docs/screenshots/appearance.jpg)

### Back up and restore

Open **Settings → Data & Backup** to back up now, open the backup folder or preview a restore. StudyFlow keeps the latest SQLite copy and up to seven earlier versions. It saves separate safety copies before an import, restore or update.

To move your work, select **Export SQLite Database**. Keep the resulting `.studyflow.sqlite` file private. On the other PC, choose **Import SQLite Database**, compare the incoming record counts and confirm the replacement. Restoring replaces study records and rewards. Pip chat history and API keys stay on each device. JSON is available under **Other export options** for archiving.

## Mobile UI preview

[Open StudyFlow Mobile](https://studyflow-mobile.bountifulchant16.chatgpt.site) or run `npm run dev:mobile` and visit http://127.0.0.1:47831/. This preview uses [the Pip ZIP](previews/pip/pip.zip) with browser storage. Choose independent setup for an empty workspace or use demo code `482716` for sample data. Settings → Connected devices lets you retry the pairing walkthrough without replacing existing records. QR decoding uses jsQR 1.4.0 (license inside the archive). Native desktop synchronization is unavailable in this browser preview.

Run `npm run build:mobile` to extract and verify the static site in an empty `previews/pip/dist` directory. Serve that directory at the root of a dedicated origin. The phone frame loads `app.html` and the original assets directly.

## Android companion

[Download StudyFlow for Android](https://github.com/gaganaweerakoon/StudyFlow/releases/download/android-v16/StudyFlow-Android.apk) (Android 8 or later). You can study offline or pair with Windows for local network sync. Use **Settings → Updates & About** to check for updates.

**If you have standard build 6 or 10, or a separate Recovery installation, keep it installed.** The permanent production signer starts at build 11. Read the [backup and transfer instructions](docs/android-updates.md#one-time-migration-from-earlier-signatures) before switching. The [browser test harness](http://localhost:3000/mobile) runs on the local server below.

## Run locally

Use **Node.js 24** and **Bun 1.4.5** to match the source checks. From the repository root, run

```sh
bun install --frozen-lockfile
npm ci --prefix .studyflow-preview
node --import tsx server.ts
```

Open [Explore Demo](http://localhost:3000/?demo=1) for a sample workspace without signing in. The [web sign-in page](http://localhost:3000/) also offers Google sign-in. The web and Offline apps have separate entry points.

## Development

The UI uses React, TypeScript and Vite. The Windows app uses Tauri, Rust and SQLite. For native Windows development, install the Rust MSVC toolchain, Microsoft C++ Build Tools and WebView2.

| Goal | Command |
| --- | --- |
| Check TypeScript | `bun run lint` |
| Build the web app | `bun run build` |
| Check Offline entry points and feature boundaries | `node offline/prepare.mjs && node offline/pip-check.mjs` |
| Build the Offline frontend | `bun run build:offline` |
| Run release and regression tests | `node --import tsx --test tests/studyflow-release.test.ts tests/refactor-architecture.test.ts tests/refactor-regressions.test.ts` |

The [source checks](.github/workflows/point-y-review.yml) cover the wider test suite. The [manual Windows workflow](.github/workflows/studyflow-offline.yml) builds the installer, verifies its signature and tests upgrades against populated workspaces.
