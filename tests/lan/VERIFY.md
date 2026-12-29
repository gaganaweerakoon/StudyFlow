# Checking paired workspaces

Use disposable workspaces with synthetic records only. Never attach QR images, identities, tokens, screenshots of accounts or databases to an issue.

## Reproduce a pair

Use one stable revision for both apps. Choose `main` for the combined checkout or `mobile` for a mobile candidate. Record the SHA before testing.

```bash
set -euo pipefail
git fetch origin main mobile
candidate=$(git rev-parse origin/main)
git worktree add --detach "../verify-$candidate" "$candidate"
cd "../verify-$candidate"
git show -s --format='Candidate %H Tree %T'
```

Use the frozen project dependencies and install the separate offline frontend dependencies in .studyflow-preview. The test driver needs Playwright, Chromium, fake-indexeddb, tsx, jsqr and @resvg/resvg-js. PIP_DRIVER and PIP_CHROMIUM can point to installed Playwright and Chromium.

Run from the combined root in a Bash shell.

```sh
bun run lint
(cd .studyflow-preview && npm run check)
bun run build:offline
node node_modules/vite/bin/vite.js build --config vite.android.config.ts
cargo test --locked --manifest-path src-tauri/Cargo.toml -p studyflow-storage -p studyflow-local-companion
cargo build --locked --manifest-path src-tauri/Cargo.toml -p studyflow-storage --example lan_store
cargo build --locked --manifest-path src-tauri/Cargo.toml -p studyflow-local-companion --example lan_fixture
TZ=Pacific/Honolulu node --import fake-indexeddb/auto --import tsx --test --test-concurrency=1 tests/mobile/{journal,combined-records,android-approval,receipt-recovery}.mjs src/mobile/standalone/*.test.ts src/companion/*.test.ts tests/lan/*.test.* tests/mobile/*.test.mjs tests/mobile/perf/*.test.mjs src/mobile/companionLogic.test.ts
node --import fake-indexeddb/auto --import tsx --test tests/verification/independent/partial-replay.mjs
python3 -B tests/mobile/paired_store_test.py
bash tests/lan/combined.sh
```

The serial script needs ports 4174 (Vite), 4179 (Android web) and 8475 (Rust peer) free in an isolated test environment. It starts and stops the two web servers, exercises fresh onboarding, partial approval across a reload, the small-screen review, offline saves, pause and reconnect. The Android review fixture depends on the sync team's updated test in `fc8c476`. Set LAN_STORE and LAN_FIXTURE only to examples built from the checkout being tested. For the separate Windows emulator job select `windows-offline` in the Android verification workflow. It requires an accelerated disposable Windows host. Its QR scan event is injected. The release and offline installer workflows are outside this test.

The linked test uses isolated Chromium contexts, the desktop provider and journal, temporary SQLite files, IndexedDB and the two React screens. It substitutes the IPC and network bridges. The latency script exercises pinned Rust loopback transport with synthetic stores, alternating edits in the same session. It reports nearest-rank p95 over 20 rounds. Neither test measures a device LAN.

To measure normal polling in the linked browser fixture, run
`LAN_DURABLE_SAMPLES=20 bash tests/lan/combined.sh`. Each alternating task edit
is timed between the observed SQLite save response and IndexedDB transaction
completion, with both stores read back before the next edit. The nearest-rank
p95 is grouped by sender. The in-process bridge and browser callbacks affect
these timings. Keep this result separate from the native LAN measurements.

## Native acceptance record

Use the same pair on a Windows desktop and Android device on the same LAN. Record OS, WebView, app versions, exact revisions and network conditions. Do not run a release workflow.

1. Cold-start offline, create separate synthetic records, save, restart and compare. Scan the QR, check that the six digits match, then approve the phone on Windows. Check that Windows shows no data review. On Android defer the compact Windows import, check neither workspace changed, then confirm. Verify pre-import Android recovery copy, exact Windows content and workspace revision, and that Android-only pre-pair records were not uploaded.
2. After the first import, create divergent edits and deletes, approve a subset of conflicting changes on Windows, and the remainder on Android; verify deferred choices survive restart. Change one copy while reviewing and check stale decisions fail. Confirm a clean reconnect opens no review.
3. Measure at least 20 small foreground edits per direction from durable save through durable remote visibility. Include polling delay. Record p95 against the two-second target and idle packet sizes. Observe any interruptions separately.
4. Edit the same field offline, reconnect in both orders and confirm the conflict explicitly. Check deletions remain unapplied until selected. Include a multi-chunk note, overlapping independent timers, a shared timer paused and resumed from opposite devices, an interrupted reply, sleep, restore and an incompatible peer.
5. Restart both, compare sorted approved records and exact file bytes, and count IDs and focus durations. Compare deferred records and device preferences against each side separately. Revoke and verify each local workspace remains usable. Report limitations and failures with redacted steps.

## Shared timer checks on Windows and Android

The linked browser test offsets the Android clock by +2500 ms by default.
Repeat with `PHONE_CLOCK_SKEW_MS=-3000` and `PHONE_CLOCK_SKEW_MS=0`.
The reported gap compares elapsed time at a common instant. The separate
observation delay includes polling and UI automation. In the Windows Offline
job, an independent WebView time sample compares the running timer with the
Windows SQLite anchor before testing pause, resume and completion.


Start on Windows, background the phone, pause on Windows and check the Android notification and updated clock after returning. Resume on Android, then finish on Windows. Repeat with devices reversed. Confirm no rating, transfer or sync review appears for the shared timer. With Wi-Fi disabled, finish the same run on both devices. Restore Wi-Fi, reopen both apps and check one matching duration and one 60 XP increase across restarts. Verify Pause live sync and unpair stop Android background polling.
