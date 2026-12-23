#!/usr/bin/env bash
# Synthetic Chromium, local SQLite and Rust TLS checks. Run in a disposable checkout.
set -euo pipefail
cd "$(dirname "$0")/../.."
printf 'Revision %s, tree %s\n' "$(git rev-parse HEAD)" "$(git rev-parse HEAD^{tree})"
if ! git diff --quiet HEAD --; then echo 'Warning: tracked files differ from this commit' >&2; fi
# The small-screen review fixture uses a fixed loopback origin.
export QA_PORT=4179
export LAN_TEST_ORIGIN="http://127.0.0.1:${VITE_TEST_PORT:-4174}"
export LAN_SAMPLES="${LAN_SAMPLES:-20}"
[[ "$QA_PORT" =~ ^[0-9]+$ && "${VITE_TEST_PORT:-4174}" =~ ^[0-9]+$ ]]
test -s android/build/web/index.html
test -x "${LAN_STORE:-src-tauri/target/debug/examples/lan_store}"
test -x "${LAN_FIXTURE:-src-tauri/target/debug/examples/lan_fixture}"
server=''
stop_server() {
  if [[ -n "$server" ]]; then
    kill "$server" 2>/dev/null || true
    wait "$server" 2>/dev/null || true
    server=''
  fi
}
trap stop_server EXIT
trap 'exit 130' INT TERM
wait_server() {
  for _ in {1..120}; do
    kill -0 "$server" || return 1
    if curl --noproxy '*' -fs --max-time 2 "$1" >/dev/null; then
      kill -0 "$server"
      return
    fi
    sleep 0.25
  done
  echo "Local server did not start at $1" >&2
  return 1
}
failed=0
check() {
  echo "Running $*"
  if ! "$@"; then
    echo "Failed $*" >&2
    failed=1
  fi
}
check node tests/lan/review.cjs
python3 -m http.server "$QA_PORT" --bind 127.0.0.1 --directory android/build/web >/dev/null 2>&1 &
server=$!
wait_server "http://127.0.0.1:$QA_PORT/"
check node tests/mobile/offline-restart.mjs
check node tests/mobile/sync-review.mjs
check env LOOPBACK=1 BROWSER_LAN=1 node --import tsx tests/mobile/native-transport.mjs
stop_server
node node_modules/vite/bin/vite.js --host 127.0.0.1 --port "${VITE_TEST_PORT:-4174}" --strictPort &
server=$!
wait_server "$LAN_TEST_ORIGIN/tests/lan/"
check node tests/lan/linked.cjs
stop_server
check env LOOPBACK=1 node --import fake-indexeddb/auto --import tsx tests/mobile/native-transport.mjs
exit "$failed"
