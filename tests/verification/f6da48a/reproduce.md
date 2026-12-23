# Reproduce the f6da48a runtime checks

Use a disposable Linux checkout with Bash, Git, Python 3, Chromium, Node 24, Rust, Java 17, Gradle 8.11.1, Android SDK 35 and Build Tools 35.0.0 on PATH. Use only synthetic profiles. The [report](README.md) separates browser and loopback measurements from device acceptance.

## Reconstruct the exact tree

Start in a clone with the verification history and both implementation tips. The original candidate was local. These steps recreate its tree without changing a branch. The new disposable commit will have its own ID.

```bash
set -euo pipefail
base=549dd40549e43d3e9823f97054ac72e6231bb3ec
a=41360976cb8b003f23eab1146236d2c06c8ef0f0
b=c5b3397b430319f4b4ddfd6e93942cd22ba02c5f
c=19fc97a137f4697dd56a8be57ec2534b4676aa32
export ROOT=$(mktemp -d)
export CAND="$ROOT/candidate"
tree=$(
  export GIT_INDEX_FILE="$ROOT/index"
  git read-tree "$b"
  git diff --binary "$base" "$a" | git apply --cached
  git diff --binary "$base" "$c" | git apply --cached
  git write-tree
)
test "$tree" = 1b018bc55469232f11442cac85e606d3f3c6542c
snapshot=$(git commit-tree "$tree" -m 'Disposable C2 reproduction')
git worktree add --detach "$CAND" "$snapshot"
git worktree add --detach "$ROOT/integration" "$base"
git worktree add --detach "$ROOT/historical" 96d02cdddd4d3898feda92068cbcac3d6a9881c0
cd "$CAND"
```

Use the prerequisites in [VERIFY.md](../../lan/VERIFY.md) for all three trees. Use the checkpoint's test files for every comparison. The recorded run used existing npm-resolved dependencies including Vite 8.4.5, TypeScript 7.1.2, React 19.3.1, Playwright Core 1.66.1, tsx 4.23.16, fake-indexeddb 6.2.9, jsqr 1.4.0 and @resvg/resvg-js 2.6.2. The archived lockfiles alone do not guarantee those versions. Ensure Gradle and Cargo caches are available for offline builds.

## Package and test

```bash
for dir in "$CAND" "$ROOT/integration" "$ROOT/historical"; do
  (
    cd "$dir"
    node node_modules/vite/bin/vite.js build --config vite.android.config.ts
    gradle --offline --max-workers=2 -p android :app:assembleDebug --console plain
    apk=android/app/build/outputs/apk/debug/app-debug.apk
    sha256sum "$apk"
    apksigner verify --verbose "$apk"
    aapt dump badging "$apk"
  )
done
for dir in "$ROOT/historical" "$ROOT/integration"; do
  python3 -B tests/mobile/perf/apk.py "$dir" . || echo "Inspect comparison failure against $dir"
done
npm run lint
npm --prefix .studyflow-preview run check
npm run build:offline
export CARGO_TARGET_DIR=$(mktemp -d)
cargo build --offline --locked --manifest-path src-tauri/Cargo.toml -p studyflow-storage --example lan_store
cargo build --offline --locked --manifest-path src-tauri/Cargo.toml -p studyflow-local-companion --example lan_fixture
export LAN_STORE="$CARGO_TARGET_DIR/debug/examples/lan_store"
export LAN_FIXTURE="$CARGO_TARGET_DIR/debug/examples/lan_fixture"
export PIP_DRIVER=playwright-core PIP_CHROMIUM=/usr/bin/chromium LAN_SAMPLES=20
unshare -Urn bash
```

The APK probe checks both signatures and all web bytes before comparing non-web entries. Both recorded comparisons exited 1 after the web checks because classes3.dex differed. Inspect each failure individually. Local debug keys affect APK hashes.

Continue in the isolated shell. The private address below is synthetic and assigned only to the loopback interface for invitation discovery. The transport connects to 127.0.0.1.

```bash
set -euo pipefail
ip link set lo up
export COMPUTERNAME=192.168.77.1
ip addr add "$COMPUTERNAME"/32 dev lo
ip -brief addr
cargo test --offline --locked --manifest-path src-tauri/Cargo.toml -p studyflow-storage -p studyflow-local-companion
python3 -B tests/mobile/paired_store_test.py
TZ=Pacific/Honolulu node --import fake-indexeddb/auto --import tsx --test --test-concurrency=1 tests/mobile/{journal,combined-records,android-approval}.mjs src/mobile/standalone/*.test.ts src/companion/*.test.ts tests/lan/*.test.* tests/mobile/*.test.mjs tests/mobile/perf/*.test.mjs src/mobile/companionLogic.test.ts
TZ=Pacific/Honolulu node --import fake-indexeddb/auto --import tsx --test tests/mobile/receipt-recovery.mjs
bash tests/lan/combined.sh
```

## Browser comparison

Keep other builds and tests stopped. Run serially in the same namespace. The [benchmark runner](../benchmark/README.md) uses 20 runs, a fresh output directory, original navigation and PDF timeouts, and the historical baseline flags. The following supplemental commands serve the built files on loopback and record each exit independently.

```bash
python3 -B tests/verification/benchmark/compare.py "$ROOT/historical" "$CAND" "$ROOT/benchmark"
run_probes() (
  cd "$1"
  shift
  unset BASELINE
  if [[ "$PWD" == "$ROOT/historical" ]]; then export BASELINE=1; fi
  export QA_PORT=4182 RUNS=20 CHROMIUM=/usr/bin/chromium
  python3 -m http.server "$QA_PORT" --bind 127.0.0.1 --directory android/build/web >/dev/null 2>&1 &
  server=$!
  trap 'kill "$server" 2>/dev/null || true; wait "$server" || true' EXIT
  sleep 1
  kill -0 "$server"
  for probe in "$@"; do
    status=0
    timeout 900 node "$CAND/tests/mobile/$probe.mjs" || status=$?
    printf '%s %s exit=%s\n' "$PWD" "$probe" "$status"
  done
)
run_probes "$ROOT/integration" perf/{bench,render,pdf,lists,transitions,fonts}
run_probes "$CAND" pdf-lifecycle confirmed-actions list-perf
run_probes "$ROOT/integration" pdf-lifecycle
run_probes "$ROOT/historical" pdf-lifecycle
run_probes "$ROOT/integration" pdf-lifecycle
```

Check each exit before interpreting timing output. Both integration lifecycle attempts printed turn timings before failing the hidden-canvas assertion. The [evidence](evidence.json) retains both attempts. Use the mean of the two middle observations for even-sized medians and sorted rank ceil(0.95 × n) for p95. Keep browser, TLS fixture and installed-device measurements separate.
