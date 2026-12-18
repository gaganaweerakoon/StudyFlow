#!/usr/bin/env bash
# Build only the instrumentation APK, signed by the same disposable debug key.
set -euo pipefail
cd "$(dirname "$0")"
bt="${ANDROID_HOME:?}/build-tools/35.0.0"
platform="$ANDROID_HOME/platforms/android-35/android.jar"
out="$(mktemp -d)"
trap 'rm -rf "$out"' EXIT
mkdir "$out/classes"
javac --release 8 -cp "$platform" -d "$out/classes" Probe.java
"$bt/d8" --lib "$platform" --min-api 26 --output "$out" "$out"/classes/dev/journey/test/*.class
"$bt/aapt" package -f -M AndroidManifest.xml -I "$platform" -F "$out/test.apk"
(cd "$out" && "$bt/aapt" add test.apk classes.dex)
"$bt/zipalign" -f 4 "$out/test.apk" "$out/aligned.apk"
mkdir -p ../../../android/build
"$bt/apksigner" sign --ks "${PILOT_DEBUG_KEYSTORE:?}" --ks-key-alias androiddebugkey \
  --ks-pass pass:android --key-pass pass:android --out ../../../android/build/pilot-probe.apk "$out/aligned.apk"
"$bt/apksigner" verify --print-certs ../../../android/build/pilot-probe.apk
