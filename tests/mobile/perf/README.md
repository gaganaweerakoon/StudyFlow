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
