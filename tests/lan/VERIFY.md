# Checking paired workspaces

Use disposable workspaces with synthetic records only. Never attach QR images, identities, tokens, screenshots of accounts or databases to an issue.

## Reproduce a pair

For the three-agent verification queue, fetch the current implementation tips and combine them locally. Include the verification branch to pick up the test harness. Keep these temporary commits local. A merge conflict requires review by the file owner. Never continue a failed merge with a partial tree.

```bash
set -euo pipefail
git fetch origin 'refs/heads/qa3/*:refs/remotes/origin/qa3/*'
a=$(git rev-parse origin/qa3/android)
b=$(git rev-parse origin/qa3/sync)
c=$(git rev-parse qa3/verification)
tree=$(git merge-tree --write-tree "$a" "$b")
pair=$(git commit-tree "$tree" -p "$a" -p "$b" -m 'Disposable implementation pair')
verified=$(git merge-tree --write-tree "$pair" "$c")
candidate=$(git commit-tree "$verified" -p "$pair" -p "$c" -m 'Disposable verification checkout')
git worktree add --detach "../verify-$candidate" "$candidate"
cd "../verify-$candidate"
printf 'Android %s\nSync %s\nVerification %s\nCandidate %s\nTree %s\n' "$a" "$b" "$c" "$candidate" "$verified"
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

The serial script needs ports 4174 (Vite), 4179 (Android web) and 8475 (Rust peer) free in an isolated test environment. It starts and stops the two web servers, exercises fresh onboarding, partial approval across a reload, the small-screen review, offline saves, pause and reconnect. The Android review fixture depends on the sync team's updated test in `fc8c476`. Set LAN_STORE and LAN_FIXTURE only to examples built from the checkout being tested. For the separate Windows emulator job use only the `verification_only` input in the Android companion workflow. It requires an accelerated disposable Windows host. Its QR scan event is injected. The release and offline installer workflows are outside this test.

The linked test uses isolated Chromium contexts, the desktop provider and journal, temporary SQLite files, IndexedDB and the two React screens. It substitutes the IPC and network bridges. The latency script exercises pinned Rust loopback transport with synthetic stores, alternating edits in the same session. It reports nearest-rank p95 over 20 rounds. Neither test measures a device LAN.

## Native acceptance record

Use the same pair on a Windows desktop and Android device on the same LAN. Record OS, WebView, app versions, exact revisions and network conditions. Do not run a release workflow.

1. Cold-start offline, create separate records, save, restart and compare. Pair with confirmation on both devices. Verify both reviews list the same IDs. Defer on each side and check saved content before approval.
2. Approve a subset on Windows, then the remainder on Android. Change one copy while reviewing and check stale decisions fail. Confirm a clean reconnect opens no review.
3. Measure at least 20 small foreground edits per direction from durable save through durable remote visibility. Include polling delay. Record p95 against the two-second target and idle packet sizes. Observe any interruptions separately.
4. Edit the same field offline, reconnect in both orders and confirm the conflict explicitly. Check deletions remain unapplied until selected. Include a multi-chunk note, overlapping timers, a paused transfer, an interrupted reply, sleep, restore and an incompatible peer.
5. Restart both, compare sorted approved records and exact file bytes, and count IDs and focus durations. Compare deferred records and device preferences against each side separately. Revoke and verify each local workspace remains usable. Report limitations and failures with redacted steps.
