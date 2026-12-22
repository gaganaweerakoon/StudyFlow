# Android workspace interoperability

Use a disposable checkout and synthetic records. The mobile branch contains the Android adapter and tests. The desktop coordinator, shared projections and Rust transport come from sync/pc. Record both remote SHAs before combining and check them again after the run.

## Combined checkout

Run from sync/mobile. Use a new temporary directory each time. These commands apply only the PC delta to the detached checkout.

```sh
git fetch origin sync/mobile:refs/remotes/origin/sync/mobile sync/pc:refs/remotes/origin/sync/pc
git rev-parse origin/sync/mobile origin/sync/pc
base=af8d9900be3194164b57f150420e26583e6015e9
pair=$(mktemp -d)
git worktree add --detach "$pair" origin/sync/mobile
git diff --binary "$base" origin/sync/pc | git -C "$pair" apply
cd "$pair"
```

Install the project dependencies in the disposable checkout. The test runners also use tsx, fake-indexeddb, playwright-core, jsqr and @resvg/resvg-js. Use Node 24, a Chromium executable, Android SDK 35, Gradle 8.11.1 with a JDK 17 toolchain, and Rust stable. Keep test-only packages out of tracked manifests.

```sh
node_modules/.bin/tsc --noEmit
node --import fake-indexeddb/auto --import tsx --test --test-concurrency=2 \
  tests/mobile/{journal,combined-records}.mjs src/mobile/standalone/*.test.ts \
  src/companion/{records,reconciliation}.test.ts tests/lan/*.test.*
node_modules/.bin/vite build --config vite.android.config.ts
gradle -p android :app:assembleDebug
cargo build --manifest-path src-tauri/local-companion/Cargo.toml --example lan_fixture
```

## Isolated transport and browser tests

Run one fixture at a time on a machine where the disposable test peer can use port 8475. The Rust host uses a temporary identity. The Node socket checks the QR certificate pin before sending data. No installed Windows database is opened. HOST_ONLY verifies QR encoding and decoding. LOOPBACK tests the paired TLS socket, both TypeScript clients, a synthetic desktop store and simulated phone storage. The 20 samples per direction start at the edit with an immediate poll, and end after acknowledgement and a storage reopen. This excludes foreground scheduling delay and Android bridge overhead.

```sh
HOST_ONLY=1 node --import tsx tests/mobile/native-transport.mjs
LAN_SAMPLES=20 LOOPBACK=1 node --import fake-indexeddb/auto --import tsx tests/mobile/native-transport.mjs
```

Serve the standalone build on loopback in a separate terminal. Use the same port for all three browser tests.

```sh
python3 -m http.server 4179 --bind 127.0.0.1 --directory android/build/web
```

```sh
export QA_PORT=4179
node tests/mobile/offline-restart.mjs
node tests/mobile/sync-review.mjs
BROWSER_LAN=1 LOOPBACK=1 node --import tsx tests/mobile/native-transport.mjs
```

The offline test blocks external requests and reopens an isolated Chromium profile three times. The small-screen test simulates the pairing bridge and review server. BROWSER_LAN connects the actual web bundle and browser IndexedDB to the Rust fixture through a test bridge. It deliberately holds a heartbeat during a phone save. TRACE_SYNC=1 records packet actions, revisions and state transitions to help distinguish an interrupted session from a live edit. Keep the three-second session expiry enabled.

## Native checks

Use a fresh disposable emulator and a separate disposable Windows installation. Set ANDROID_SERIAL to the emulator serial and QA_EVIDENCE to a fresh local directory. Put adb, aapt and apksigner on PATH. Run the script on the debug APK only.

```sh
QA_PERSISTENCE=1 bash tests/mobile/native-quickcheck.sh android/app/build/outputs/apk/debug/app-debug.apk "$QA_EVIDENCE"
node --import tsx tests/mobile/native-transport.mjs
```

The second command uses the emulator WebView and synthetic Rust host. The separate Windows exercise uses tests/mobile/paired.mjs with the Android debug WebView forwarded to port 9223 and the Windows UI fixture. Inspect the visible selection, reject unexpected rows and verify both stores after reopening. Report the measured foreground LAN p95 separately. QR images, codes, pairing credentials and profiles stay local.

## Recorded checks

Mobile 429a1c4bde1d285b5cc4a9ece93cf066cb66a385 with PC f6db76f06b9211f498fcccb5452742c931274f48 passed 47 combined Node checks. The Linux Rust TLS fixture with synthetic storage and the software emulator paused measured 712 ms PC to phone and 666 ms phone to PC at p95 over 20 immediate-poll edits each. The reviewed 310 kB PDF, ink, compact restart, interrupted commit replay and revocation passed. Under concurrent CPU load some sessions expired and required reconnect. One Chromium run entered review unexpectedly. Three consecutive instrumented reruns passed. These are Linux results. Native Windows plus Android, including the foreground LAN p95, still needs independent verification. See issues #96 and #111 for subsequent revisions.
