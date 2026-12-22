# Android performance handoff

Branch `perf/android` starts at `integration/lan-ui` commit `96d02cd`.
Measurements use the production Android web bundle in Linux Chromium
156.0.8078.79, 360 × 740 CSS pixels, with synthetic IndexedDB profiles.
The Cloud host has a four-CPU quota and 16 GiB limit. The browser measurements exclude
installed APKs, Android emulators, physical phones and live PC pairs. The results
support smaller logical writes and fewer redundant renders. They do not
establish device performance or a physical disk-write ratio.

## Measured changes

The comparison uses [the repeat baseline](baseline-repeat.jsonl) and
[the final app build](after.jsonl) at `111f899`. Later runner and report
changes do not change the app. Each cell gives median / nearest-rank p95
in milliseconds. Reload, navigation and task saves use ten observations
each. Draft saves and input handlers use 40 each. At ten observations
the p95 is the maximum. [The original baseline](baseline.jsonl) and
[the earlier optimized run](after-intermediate.jsonl) show host variability.

| Fixture | Measurement | Base | After |
| --- | --- | ---: | ---: |
| Empty | Reload to Home | 660 / 1,039 | 612 / 922 |
| Empty | Tasks | 49 / 103 | 38 / 87 |
| 1,000 tasks and 100 notes | Reload to Home | 963 / 6,875 | 1,029 / 2,812 |
| Same | Tasks | 187 / 1,055 | 211 / 655 |
| Same | Task save | 148 / 4,070 | 151 / 251 |
| Same | Draft save | 160 / 293 | 75 / 200 |
| Same | Input handler | 65 / 187 | 5 / 23 |
| Plus 8 MiB file | Reload to Home | 1,323 / 1,456 | 340 / 489 |
| Same | Tasks | 160 / 808 | 65 / 92 |
| Same | Task save | 155 / 364 | 84 / 117 |
| Same | Draft save | 137 / 270 | 38 / 73 |
| Same | Input handler | 50 / 140 | 2 / 6 |

**Regressions and uncertainty.** Without the file, populated median
reload, Tasks and task save all rose. One earlier optimized reload took
8,196 ms. The empty baseline median also varied from 422 to 660 ms.
Do not infer a speedup from adding an attachment. The 100 ms navigation
target was missed in several configurations. The 2 s cold launch target
remains untested. Entry JavaScript grew from 429,543 to 433,041 bytes.
Issue #114 requires installed startup measurements before changing loading.

| Logical requests with the 8 MiB file | Base | After |
| --- | ---: | ---: |
| 40 draft edits, puts | 120 | 80 |
| Draft JSON value bytes | 17,584,460 | 2,004,380 |
| Draft Blob references by size | 320 MiB | 0 |
| 10 task edits, puts | 30 | 30 |
| Task JSON value bytes | 4,392,020 | 7,176 |
| Task Blob references by size | 80 MiB | 0 |
| Web asset bytes | 6,265,370 | 5,450,206 |

## Debug APK comparison

The Android 35 standalone debug APK shrank by **629,998 bytes (11.8%)**.
Both builds used Java 17, Gradle 8.11.1, SDK 35 and build tools 35.0.0.
Both passed `apksigner verify`. All packaged web files matched the respective
Vite output, and all 61 archive entries outside `assets/` were byte-identical.
See [the APK measurements and SHA-256 values](apk.jsonl). Local debug
signatures vary between machines. Installed storage and release APK size
still require separate measurements.

| Measurement | Base `96d02cd` | Candidate `5a5e178` |
| --- | ---: | ---: |
| Debug APK bytes | 5,319,424 | 4,689,426 |
| Packaged assets | 208 | 168 |
| Compressed web bytes | 3,596,823 | 2,973,654 |
| Compressed TTF and WOFF bytes | 624,307 | 0 |

## Other checks

- **#115** Five draft edits with Home and expanded Tasks mounted caused 910
  task-date formatting calls before and zero afterward. Three navigation
  cycles ended at 7.61 MB versus 7.56 MB of JS heap after forced collection.
  This is insufficient evidence of a retained-memory improvement.
- **#116** The old interval requested 60 callbacks per minute while paused.
  The controlled-clock test observed one minute-boundary refresh in 60 paused
  seconds and no callbacks in 90 hidden seconds. It checked immediate catch-up.
  Actual WebView timer throttling, CPU and wakeups remain unmeasured.
- **#118** A synthetic, lightly drawn 12-page PDF with 4 MiB of padding
  required 11 file reads before and one after for opening plus ten turns.
  Median / p95 fell from 438.5 / 657 ms to 60 / 72 ms. Rapid turns, zoom,
  page-specific pen strokes, removal and malformed input passed. A complex
  document and native peak memory still need profiling.
- **#120** One subject with 1,000 tasks mounted 1,000 rows collapsed and
  expanded. It now mounts zero collapsed and 30 on expansion. The test
  expanded to 60, opened the last task, returned and collapsed. JS heap at
  this step went from 12.86 to 8.11 MB. Intervals above 17 ms went from
  19/20 to 2/20. Host load varied, including a concurrent build during part
  of the baseline. Confirm frame timing at 60 Hz. Tasks, Planner day,
  Notes, deck and study history already capped initial rows at 30.
- **#121** The standalone build omitted 20 WOFF and 20 TTF fallbacks totaling
  816,780 bytes. All 20 KaTeX faces loaded, a formula rendered and all 102
  WebP assets decoded offline. One WOFF2 face is inlined. Check older WebViews,
  all themes and installed size on Android.
- **#122** In ten drawer cycles, normal-motion open / close / route medians
  changed from 59 / 54 / 60 ms to 53 / 53 / 53 ms. Reduced-motion medians
  rose from 94 / 85 / 76 ms to 117 / 118 / 136 ms. Intervals above 17 ms
  were 28/43 to 27/42 and 27/43 to 29/42 respectively. No consistent
  frame-time win was established. Existing reduced-motion styling disabled
  onboarding animation. Repeated taps, Escape, the Back callback and focus
  return passed. No design changes were made.
- **#117, #119 and #123** Tests covered legacy migration, failure before
  revision commit, stale handles, rapid draft saves, explicit discard,
  replacement by equal-size files, backup restore, renderer crash,
  persistent restart, quota errors and storage denial. Strict completion
  still gates the saved event. Unconfirmed text can be lost on process death.
  The normalized database requires this reader or a newer compatible version.
  Keep a portable backup before upgrade testing. Older builds cannot read the
  new layout directly. Recovery copies and portable backups retain full data.

## Reproduce and verify

Follow [the setup and emulator instructions](README.md). Run from the root.

```sh
node_modules/.bin/tsc --noEmit
node --import fake-indexeddb/auto --import tsx --test tests/mobile/{combined-records,journal,perf/*.test}.mjs tests/lan/*.test.* src/mobile/standalone/*.test.ts
node tests/mobile/offline-restart.mjs
PHONE_URL=http://127.0.0.1:4182/ PIP_DRIVER=playwright-core node tests/standalone/persistence.cjs
PHONE_URL=http://127.0.0.1:4182/ PIP_DRIVER=playwright-core STUDYFLOW_QA_TIMEOUT=30000 node tests/standalone/workflows.cjs
PHONE_URL=http://127.0.0.1:4182/ PIP_DRIVER=playwright-core node tests/standalone/settings.cjs
for test in bench render pdf fonts lists transitions restart
do
  node tests/mobile/perf/"$test".mjs || exit 1
done
```

The production build, type check, 44 automated unit and interoperability
tests, unpaired restart, simulated reminder bridge and browser performance
checks passed. The offline UI suite passed planning, timer, annotated PDF,
cards, practice, Pip, backup, restore and network isolation. All 16 settings
checks passed at 340 px. Chromium requested a missing loopback favicon.
The emulator script was syntax-checked, its non-emulator guard
was exercised and the shared navigation and recovery routines ran in Chromium.
The installed Android runner remains unverified.

## Upgrade and pairing checks at `1016d71`

- The [offline upgrade test](upgrade.mjs) used the production bundles from
  `96d02cd` and the candidate. An injected quota failure during migration
  displayed Retry. The original build reopened the same records with no
  partial rows. On retry, the candidate advanced the revision exactly once
  across two launches. The task, timer, draft, attachment contents and link,
  onboarding flag and full journal matched the original profile.
- The small-screen review, production browser LAN test and linked SQLite
  and IndexedDB test passed with the onboarding setup below. Coverage
  included partial approvals, delayed edits, conflict review, deletion
  approval, pause across restart and no traffic while paused. The linked
  test checked all 180,000 attachment bytes and verified the unchanged
  file was not retransmitted after reconnect.
- With 20 edits per direction, the Rust TLS loopback test reported 914 ms
  p95 from the synthetic PC and 986 ms from the simulated phone. It also
  verified commit recovery, reviewed PDF and ink, compact reconnect and
  revocation. These figures include an immediate poll with synthetic
  stores, exclude Android scheduling and real radio latency, and were
  collected during an emulator boot attempt. No native latency claim follows.

The Rust examples used unchanged storage and local-companion sources in
an isolated Cargo workspace, with dependencies verified against the project
lockfile. See [linked setup](../../lan/VERIFY.md) and [mobile setup](../SYNC.md).
For the TLS loopback test use `LAN_SAMPLES=20`. The three browser fixtures
assume onboarding has finished. The stock small-screen review timed out
at the welcome screen. A local Playwright helper performed the following
actions after the first phone navigation, before the fixture continued.
The shared tests and production app received no onboarding changes.

```js
await page.getByRole('button', {name: 'Continue without pairing'}).click();
await page.getByRole('button', {name: 'Skip for now'}).click();
await page.waitForSelector('.home-day');
```

## Device acceptance

No physical Android device was attached. The Cloud host has no KVM support.
Android Emulator 37.3.10.0 reached ADB on a 3,072 MiB AOSP Android 15
x86_64 profile with two virtual CPUs, 720 × 1,280 pixels, 320 dpi,
SwiftShader and software CPU emulation. Android never completed startup.
The system watchdog terminated `system_server` on both boot attempts.
These are OS diagnostics, recorded before installing either APK.

```text
Watchdog (751)  WATCHDOG KILLING SYSTEM PROCESS: Blocked in handler on main thread (main) for 136s
Watchdog (1593) WATCHDOG KILLING SYSTEM PROCESS: Blocked in handler on main thread (main) for 100s
```

No installed timing or restart results are available. Keep #114 loading
changes gated on an Android baseline with an actionable Home screen.

Run the device matrix in the README before accepting the targets. Include
upgrade and rollback via portable backup, real low disk space, OS process
death, actual renderer loss, alarm delivery, timer and widget across lock,
native pairing and reconnect, TalkBack, keyboard, Back, all approved screens
and themes, and physical-device battery measurements.

## Pushed changes

| Issue | Commit | Scope |
| --- | --- | --- |
| #124 | `80a2bad` | Baseline and repeatable fixtures |
| #117 | `34542d2` | Ordered draft-only saves |
| #119 | `7e80c68`, `c548b7b` | Incremental records and phone test readers |
| #123 | `0fe067b`, `111f899`, `1016d71` | Recovery runners and storage safeguards |
| #116 | `657f6c4` | Visible clock lifecycle |
| #115 | `baf0086` | Hidden destination rendering |
| #118 | `35e5e5a` | PDF reuse and cancellation |
| #121 | `005f721`, `ec5022d` | Standalone KaTeX packaging and APK measurement |
| #120 | `44d6164` | Subject and goal lists |
| #122 | `21b6ea5` | Transition and focus checks |
| #114 | `120a7dc` | Installed startup measurement runner |
