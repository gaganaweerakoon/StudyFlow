#!/usr/bin/env bash
# Run from the root after the locked Cargo tests. Only synthetic data is used.
set -euo pipefail
test -f "${PIP_DRIVER:?}/index.mjs" && test -x "${PIP_CHROMIUM:?}" || exit 1
export CARGO_TARGET_DIR="$PWD/src-tauri/target"
testdir="$CARGO_TARGET_DIR/pip-test-storage"
mkdir -p "$testdir"
cp src-tauri/Cargo.lock "$testdir/Cargo.lock"
cat > "$testdir/Cargo.toml" <<'TOML'
[workspace]

[package]
name = "pip-test-storage"
version = "0.1.0"
edition = "2021"
publish = false

[[bin]]
name = "pip-test-storage"
path = "../../../tests/pip/context/storage.rs"

[dependencies]
studyflow-storage = { path = "../../storage" }
serde_json = "1"
TOML
cargo build --offline --manifest-path "$testdir/Cargo.toml"
export PIP_STORAGE_BRIDGE="$CARGO_TARGET_DIR/debug/pip-test-storage"
node --test tests/pip/context/workspace.test.mjs
