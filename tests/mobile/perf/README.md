# Standalone Android performance checks

Use Node 24, Chromium, playwright-core and fake-indexeddb as in [the mobile setup](../SYNC.md).
Run from the checkout root. Use the same machine and browser for both revisions.

```sh
bun install --frozen-lockfile
bun x vite build --config vite.android.config.ts
python3 -m http.server 4182 --bind 127.0.0.1 --directory android/build/web
# In a second shell
node tests/mobile/perf/bench.mjs
```

The browser test denies non-loopback requests. Each disposable profile starts with
a v1 database. The initial open is excluded so migration runs once. Reload time
runs from navigation start until an enabled, laid-out Home action is observed
on an animation frame. Tasks time runs from the navigation click to the first
visible search input. These include loopback and test harness overhead. They
cannot establish Android cold-start or hardware frame budgets.

Each populated profile has 1,000 tasks, 100 notes and a 50,000-character draft.
The last profile adds one 8 MiB Blob. Each run completes one more open task.
The typing check dispatches 40 individual edits, waiting 50 ms after each
durable save. Handler duration measures synchronous input dispatch. Save time
includes UI work through the shell's committed-save event. Report median and
nearest-rank p95. Payload totals count IndexedDB puts, UTF-8 JSON value bytes
and referenced Blob sizes separately. These describe logical write requests.
They exclude keys, deletes, serialization overhead, deduplication and disk I/O.

## Installed runs still required

Use isolated synthetic debug installs on a 3 GB configuration, mid-range phone
and flagship. Record device or emulator, RAM, OS, WebView, refresh rate, build
SHA, APK bytes, installed size and exact fixture counts. Repeat unpaired offline
and with a confirmed native pair. Keep refresh rate, thermal state, power mode
and dataset fixed. Test onboarding separately from returning Home. For at least
20 launches per condition measure process start through an actionable control
and tap through interactive destination. Report medians and p95 against the
proposed 2,000 ms and 100 ms budgets. Keep Activity display time separate.

Capture Perfetto frame timelines, slow frames over 16.67 ms at 60 Hz, app and
renderer PSS, idle CPU and wakeups, active/paused/locked focus, typing, saves,
large PDF turns, list scrolling and repeated route changes. Use physical phones
for battery. Repeat after integration and check recovery, native pairing, Back,
TalkBack, keyboard, alarms and widget state before accepting any device target.

## Offline recovery

Run `node tests/mobile/perf/restart.mjs` with the loopback server above.
It crashes a disposable Chromium renderer, injects a quota error after a
draft put, reopens the persistent profile and checks explicit discard.

For a fresh, unlocked Android emulator, turn on airplane mode and turn off
Wi-Fi before testing. Install adb and aapt on PATH. Use the standalone debug
APK and Node 24. The runner refuses an existing install and leaves the new
profile in place for inspection. Capture stdout with the APK revision.

```sh
ANDROID_SERIAL=emulator-5554 node tests/mobile/perf/emulator.mjs android/app/build/outputs/apk/debug/app-debug.apk
```

The emulator test requires CDP Page.crash support. A missing recovery screen
fails the test. Launch logs include host and debugger overhead. Verify enabled
system alarms, physical storage pressure and upgrades separately.

The emulator runner records onboarding separately, then repeats cold launch
and first navigation to Tasks and Notes for an empty profile and a small
populated one. Set `RUNS=20` for acceptance measurements. Build the APK from
the logged revision. Host-to-Home includes ADB and debugger attachment, so
corroborate with a device trace before attributing any change to app code.
The run prints the sample count, median and p95 for each condition.
Use the same runner on both revisions with separate fresh emulators.

## Compare debug packages

Use clean checkouts of both revisions, the same debug key, Java 17,
Gradle 8.11.1, SDK 35 and build tools 35.0.0 with apksigner on PATH.
In each checkout, install the locked dependencies, build the standalone
web output as above, then run `gradle -p android :app:assembleDebug`.
From the candidate checkout run the comparison with the baseline path.

```sh
python3 tests/mobile/perf/apk.py /path/to/base .
```

The probe verifies signatures, checks every web file against its packaged
bytes and rejects changes outside the assets directory. The revision labels
come from the checkout heads. Keep both checkouts unchanged after building.

## Interrupted offline upgrade

Build the standalone web output in a separate checkout of `96d02cd` and in
the candidate checkout. Run from the candidate with both builds on disk.

```sh
node tests/mobile/perf/upgrade.mjs /path/to/base/android/build/web
```

The test serves both builds from local files at the same intercepted origin.
It creates a persistent Chromium profile, completes independent onboarding
and saves a task, timer and draft with a text file using the original app.
It interrupts migration at the revision write and checks the Retry screen,
the original journal, the absence of partial rows and reopening in the old
app. It then upgrades successfully and opens the new app twice to check
that the revision advances exactly once and the committed data survives.
This checks rollback of a failed migration. After a successful migration,
returning to the old app requires a portable backup and a separate profile.
