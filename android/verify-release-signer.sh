#!/usr/bin/env bash
# Public signer of the standard android-v10 APK. A matching package name alone
# is insufficient for an Android in-place update.
set -euo pipefail
apk=${1:?Pass the signed standard APK}
expected=a22501404ef264588cd0fea7bc739502edee40f360579fc771eb4d7c0f9e18e6
report=$("${APKSIGNER:-apksigner}" verify --verbose --print-certs "$apk")
printf '%s\n' "$report"
if ! grep -Fxq 'Number of signers: 1' <<<"$report" ||
   ! grep -Fxq "Signer #1 certificate SHA-256 digest: $expected" <<<"$report"; then
  echo "Signer differs from android-v10. Do not distribute this APK." >&2
  exit 1
fi
