# Checking paired workspaces

Use disposable workspaces with synthetic records only. Never attach QR images, identities, tokens, screenshots of accounts or databases to an issue.

## Reproduce a pair

Fetch the two assigned branches and record the full commit IDs. Start a detached worktree at the PC commit, then apply the binary diff from af8d9900be3194164b57f150420e26583e6015e9 to the mobile commit with git apply --index. Record git write-tree. Keep this worktree local. Use the frozen project dependencies and install the separate offline frontend dependencies in .studyflow-preview. The test driver needs Playwright, Chromium, fake-indexeddb, tsx, jsqr and @resvg/resvg-js. PIP_DRIVER and PIP_CHROMIUM can point to installed Playwright and Chromium.

Run from the combined root in a Bash shell.

```sh
bun run lint
(cd .studyflow-preview && npm run check)
bun run build:offline
cargo test --locked --manifest-path src-tauri/Cargo.toml -p studyflow-storage -p studyflow-local-companion
cargo build --locked --manifest-path src-tauri/Cargo.toml -p studyflow-storage --example lan_store
cargo build --locked --manifest-path src-tauri/Cargo.toml -p studyflow-local-companion --example lan_fixture
TZ=Pacific/Honolulu node --import fake-indexeddb/auto --import tsx --test --test-concurrency=1 tests/mobile/{journal,combined-records}.mjs src/mobile/standalone/*.test.ts src/companion/{records,reconciliation}.test.ts tests/lan/{assets,exchange,writer}.test.ts tests/lan/{protocol,session}.test.mjs
node tests/lan/review.cjs
LAN_SAMPLES=20 LOOPBACK=1 node --import fake-indexeddb/auto --import tsx tests/mobile/native-transport.mjs
```

Start the development server in a separate terminal with
`node_modules/.bin/vite --host 127.0.0.1 --port 4174 --strictPort`.
Run `node tests/lan/linked.cjs`. LAN_STORE and LAN_FIXTURE can point to prebuilt examples from the same sources. Keep port 8475 free during the TLS test.

The linked test uses isolated Chromium contexts, the desktop provider and journal, temporary SQLite files, IndexedDB and the two React screens. It substitutes the IPC and network bridges. The latency script exercises pinned Rust loopback transport with synthetic stores, alternating edits in the same session. It reports nearest-rank p95 over 20 rounds. Neither test measures a device LAN.

## Native acceptance record

Use the same pair on a Windows desktop and Android device on the same LAN. Record OS, WebView, app versions, exact revisions and network conditions. Do not run a release workflow.

1. Cold-start offline, create separate records, save, restart and compare. Pair with confirmation on both devices. Verify both reviews list the same IDs. Defer on each side and check saved content before approval.
2. Approve a subset on Windows, then the remainder on Android. Change one copy while reviewing and check stale decisions fail. Confirm a clean reconnect opens no review.
3. Measure at least 20 small foreground edits per direction from durable save through durable remote visibility. Include polling delay. Record p95 against the two-second target and idle packet sizes. Observe any interruptions separately.
4. Edit the same field offline, reconnect in both orders and confirm the conflict explicitly. Check deletions remain unapplied until selected. Include a multi-chunk note, overlapping timers, a paused transfer, an interrupted reply, sleep, restore and an incompatible peer.
5. Restart both, compare sorted approved records and exact file bytes, and count IDs and focus durations. Compare deferred records and device preferences against each side separately. Revoke and verify each local workspace remains usable. Report limitations and failures with redacted steps.
