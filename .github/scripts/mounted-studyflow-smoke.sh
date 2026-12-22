#!/usr/bin/env bash
# Release regression checks using synthetic workspaces and loopback bridges.
# This does not run or package the installed Windows or Android applications.
set -euo pipefail

cd "$(dirname "${BASH_SOURCE[0]}")/../.."
work=$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/studyflow-mounted.XXXXXX")
servers=()
cleanup() {
  local status=$?
  trap - EXIT
  if (("${#servers[@]}")); then
    kill "${servers[@]}" 2>/dev/null || true
    wait "${servers[@]}" 2>/dev/null || true
  fi
  rm -rf -- "$work"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

# Do not expose ambient provider or workspace keys to these child processes.
env_base=(env -i "PATH=$PATH" "HOME=$HOME" "TMPDIR=$work" CI=true)
driver=${PIP_DRIVER:-"${RUNNER_TEMP:-${TMPDIR:-/tmp}}/pip-browser/node_modules/playwright"}
if [[ ! -d "$driver" ]]; then
  printf 'Mounted checks: Playwright is missing at %s\n' "$driver" >&2
  exit 1
fi

start_vite() {
  local label=$1 config=$2 port=$3
  "${env_base[@]}" node --input-type=module - "$config" "$port" "$work/$label-cache" >"$work/$label.log" 2>&1 <<'JS' &
import { createServer } from 'vite';
const [configFile, port, cacheDir] = process.argv.slice(2);
const server = await createServer({
  configFile, cacheDir, mode: 'test',
  ...(configFile==='vite.android.config.ts' ? {build:{outDir:'pilot-web'}} : {}),
  server: { host: '127.0.0.1', port: Number(port), strictPort: true },
});
await server.listen();
JS
  servers+=("$!")
}

wait_for_fixture() {
  local label=$1 url=$2 pid=$3
  for ((i=0;i<30;i++)); do
    kill -0 "$pid" 2>/dev/null || break
    if curl -fs --max-time 2 --noproxy '*' "$url" >/dev/null &&
       kill -0 "$pid" 2>/dev/null; then return 0; fi
    sleep 1
  done
  printf 'Mounted checks: %s fixture did not start (%s).\n' "$label" "$url" >&2
  tail -n 40 "$work/$label.log" >&2
  return 1
}

desktop=http://127.0.0.1:4395
phone=http://127.0.0.1:4498
start_vite desktop vite.config.ts 4395
start_vite companion vite.android.config.ts 4498
wait_for_fixture desktop "$desktop/tests/assistant-remount/" "${servers[0]}"
wait_for_fixture companion "$phone/" "${servers[1]}"

test_env=("${env_base[@]}" "PIP_DRIVER=$driver"
  "ASSISTANT_REMOUNT_ORIGIN=$desktop" "PLANNER_FOCUS_ORIGIN=$desktop"
  "COMPANION_COMMIT_ORIGIN=$desktop" "COMPANION_SWITCH_ORIGIN=$phone" "COMPANION_MANUAL_SYNC_ORIGIN=$phone")
if [[ -n ${PLAYWRIGHT_BROWSERS_PATH:-} ]]; then test_env+=("PLAYWRIGHT_BROWSERS_PATH=$PLAYWRIGHT_BROWSERS_PATH"); fi
if [[ -n ${PIP_CHROMIUM:-} ]]; then test_env+=("PIP_CHROMIUM=$PIP_CHROMIUM"); fi
if [[ -n ${FONTCONFIG_FILE:-} ]]; then test_env+=("FONTCONFIG_FILE=$FONTCONFIG_FILE"); fi

run_suite() {
  local title=$1 file=$2 status
  printf '\n=== %s ===\n' "$title"
  if "${test_env[@]}" timeout --kill-after=8s 80s node "$file"; then
    printf 'Passed: %s\n' "$title"
  else
    status=$?
    printf 'Failed: %s (exit %s)\n' "$title" "$status" >&2
    return "$status"
  fi
}

run_suite 'Pip history after desktop sign-out and remount' tests/assistant-remount/acceptance.cjs
run_suite 'Planner to Focus and durable completion' tests/planner-focus/acceptance.cjs
run_suite 'Android Companion to desktop Focus handoff' tests/companion-switch/linked.cjs
run_suite 'Android Calendar acknowledgements and pair isolation' tests/companion-manual-calendar-sync/acceptance.cjs
run_suite 'Android reconnect during an outstanding pull' tests/companion-manual-calendar-sync/reconnect.cjs
run_suite 'Shared Tasks on desktop and Android with encrypted peer frames' tests/shared-study/acceptance.cjs
