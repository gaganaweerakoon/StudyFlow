# StudyFlow

Plan your week, start a timer from a scheduled task, and see how much time you actually studied. **StudyFlow Offline** keeps your workspace in SQLite on your Windows PC. You can use the planner, notes, timer and review tools without an account or an internet connection.

[Download for Windows x64](https://github.com/gaganaweerakoon/StudyFlow/releases/latest) · [Try the web demo](#run-locally) · [Feature tour](#feature-tour) · [Android preview](#android-companion) · [Development](#development)

![Dashboard showing 1 hour 20 minutes of focus today, the weekly plan, two remaining sessions and a quick-start timer](docs/screenshots/dashboard.jpg)

## Install or update

- **New installation** — Open the [latest release](https://github.com/gaganaweerakoon/StudyFlow/releases/latest) and download the Windows file ending in `_x64-setup.exe`.
- **Already installed** — Open **Settings → Updates & About → Check for updates**. Choose **Download Update**, then **Restart & Update**. StudyFlow verifies the updater signature and saves a safety copy before installation.

The [v2.1.3 release](https://github.com/gaganaweerakoon/StudyFlow/releases/tag/v2.1.3) includes a Tauri updater signature and SHA-256 checksums. The installer and app lack a Windows Authenticode signature, so Windows may show an unknown publisher.

### Optional ChatGPT MCP preview

The [MCP setup guide](mcp/README.md) covers the separate Windows preview and its permissions. This installer replaces the Offline executable and opens the same database. Back up before installing. The connection is off by default. A public HTTPS address and a ChatGPT workspace that allows custom MCP servers are required. Standard Offline installations stay on the normal update channel.

### What changed in 2.1.3

- Set text zoom from **90% to 130%** and choose separate fonts for the interface and numbers.
- Let **Smart Accent** follow the subject you’re studying, or keep a fixed accent.
- Open recordings from **Pip → Today** in your browser. Chart tooltips now show at most two decimal places.
- Move your workspace to another PC with **Export SQLite Database** and preview the file before restoring.

## Feature tour

The screenshots show the Offline interface in Light and Midnight themes with sample study records.

### Plan a week

Drag an unscheduled task into **Study Planner**. Switch between Day, Week, Month and Agenda views, edit recurring sessions, and compare the workload across subjects. Leave **Counts toward study time** off for meals or breaks.

![Weekly planner with Chemistry, Physics and Combined Mathematics blocks alongside weekly study load and unscheduled tasks](docs/screenshots/planner.jpg)

Use **Subjects** to organize chapters and topics. Track due dates in **Tasks**, link a task to a milestone in **Goals**, and check upcoming deadlines in **Exams**.

### Record a focus session

Choose **Scheduled** to use the time left in a block, **Pomodoro** for cycles, or **Custom** for a different duration. The floating Windows timer keeps pause and resume controls visible while you work in another app.

![Midnight theme with a scheduled Complex numbers timer and editable History entries](docs/screenshots/focus.jpg)

If StudyFlow closes mid-session, resume from the saved checkpoint or keep the elapsed time. In **Focus Timer → History**, use **Log study time** or **Edit** to correct a record while leaving the linked task open.

### Turn notes into review material

Write Markdown and equations in **Notes**. Use **Split** to compare the source with the rendered page, or switch to **Read** to follow lesson links. Attach PDFs, annotate pages and use the Draw tab for handwritten work.

![Notes in Split mode showing a chemistry example with a Markdown table and rendered concentration equations](docs/screenshots/notes.jpg)

Review flashcards with **Again**, **Hard**, **Good** or **Easy**. **Retention Intelligence** estimates recall over the next 14 days and helps you schedule short reviews. Use timed **Practice Tests** to check weak topics.

<details>
<summary>See the recall forecast and deck breakdown</summary>

![Flashcard recall forecast with a 14-day forgetting curve and deck-level review risks](docs/screenshots/flashcards.jpg)

</details>

### Check progress and earn rewards

**Analytics** compares planned and recorded hours, breaks time down by subject and shows how long your focus sessions lasted. In **Achievements**, inspect the requirements for each tier, pin up to three awards and unlock titles and accessories for Pip.

![Achievements showing a Bronze Deep Focus Craft medal and progress toward Silver](docs/screenshots/achievements.jpg)

<details>
<summary>See the weekly analytics report</summary>

![Weekly analytics with 14 hours 40 minutes recorded, a subject breakdown and a distribution of session lengths](docs/screenshots/analytics.jpg)

</details>

### Study with Pip

Open **AI Assistant → Today** for the current session, upcoming work and verified focus minutes. Select **Open recording** next to a linked lesson to launch your default browser. This summary uses local records. For online explanations, quiz generation or help with a document, configure a Gemini API key in **Settings → Pip**. Review the selected context before sharing it with Gemini and check proposed changes before applying them.

<details>
<summary>See Pip’s local Today view</summary>

![Pip Today showing a Physics session with an Open recording button and 80 minutes of verified focus](docs/screenshots/pip.jpg)

</details>

### Customize the workspace

Under **Settings → Appearance**, try DM Sans, Plus Jakarta Sans or Lora. JetBrains Mono, Roboto Mono and Source Code Pro are available for the whole interface or just numbers and code. All six fonts work offline. Use the sample timer to check readability as you adjust the size.

**Smart Accent** is on by default. A running or paused focus session takes priority, followed by the subject in view or the current study block. Your chosen accent appears when there’s no active subject. You can also change panel corners, increase text contrast and reduce motion.

![Appearance in Midnight with Plus Jakarta Sans, Source Code Pro, 110% zoom and Smart Accent enabled](docs/screenshots/appearance.jpg)

### Back up and restore

Open **Settings → Data & Backup** to back up now, open the backup folder or preview a restore. StudyFlow keeps the latest SQLite copy and up to seven earlier versions. It saves separate safety copies before an import, restore or update.

To move your work, select **Export SQLite Database**. Keep the resulting `.studyflow.sqlite` file private. On the other PC, choose **Import SQLite Database**, compare the incoming record counts and confirm the replacement. Restoring replaces study records and rewards. Pip chat history and API keys stay on each device. JSON is available under **Other export options** for archiving.

<details>
<summary>See the backup and recovery controls</summary>

![Data and Backup settings with automatic backups, verification status and SQLite export and import controls](docs/screenshots/backup.jpg)

</details>

## Android companion

The [Android project](android/) and [browser preview](http://localhost:3000/mobile) cover Today, Calendar, Focus and Settings. Start the local server below to try the phone interface with sample data. Cross-device sync is a [separate development project](dev/connected/README.md) and is outside the Windows Offline release.

## Run locally

Use **Node.js 24** and **Bun 1.4.5** to match the source checks. From the repository root, run

```sh
bun install --frozen-lockfile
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
