#!/usr/bin/env bash
# Pinned certificate of the standard production package, not a debug key.
set -euo pipefail
root=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
apk=${1:?Pass the signed standard APK}
expected=$(<"$root/release-signer.sha256")
[[ "$expected" =~ ^[a-f0-9]{64}$ ]] || { echo "Invalid pinned certificate" >&2; exit 1; }
report=$("${APKSIGNER:-apksigner}" verify --verbose --print-certs "$apk")
printf '%s\n' "$report"
if ! grep -Fxq 'Number of signers: 1' <<<"$report" ||
   ! grep -Fxq "Signer #1 certificate SHA-256 digest: $expected" <<<"$report"; then
  echo "Signer differs from the pinned production certificate. Do not distribute this APK." >&2
  exit 1
fi
