#!/usr/bin/env bash
# Run only after reviewed signing; exercise the exact candidate without debuggable WebView.
set -Eeuo pipefail
export LC_ALL=C
serial=${ANDROID_SERIAL:?use a disposable new emulator}
[[ "$serial" =~ ^emulator-[0-9]+$ ]]
candidate=${1:?pass signed candidate APK}; evidence=${2:?pass evidence directory}
tools="${ANDROID_HOME:?}/build-tools/35.0.0"
pkg=io.github.gaganaweerakoon.studyflow.directrecovery
signer=c2ce5dfc46f25d8b7bd72bbafc72f52a429a5a2b5723a1e7e5bd59d47f0a3098
mkdir -p "$evidence"
baseline="${RUNNER_TEMP:?}/StudyFlow-Recovery-v7.apk"
curl --proto '=https' --proto-redir '=https' --retry 2 --fail --silent --show-error --location \
  https://github.com/gaganaweerakoon/StudyFlow/releases/download/android-recovery-v7/StudyFlow-Android-Recovery.apk -o "$baseline"
printf '%s  %s\n' 42d1400fd6140a03ffb3976131dbc95acc10b06d52bc79ba83e25cf6091f5dcf "$baseline" | sha256sum -c
verify() {
  local apk=$1 code=$2 version=$3 label=$4
  "$tools/apksigner" verify --verbose --print-certs "$apk" > "$evidence/$label-signing.txt"
  test "$(sed -n 's/^Signer #[0-9]* certificate SHA-256 digest: //p' "$evidence/$label-signing.txt")" = "$signer"
  "$tools/aapt2" dump badging "$apk" > "$evidence/$label-badging.txt"
  grep -F "package: name='$pkg' versionCode='$code' versionName='$version'" "$evidence/$label-badging.txt"
  grep -Eq "^(minSdkVersion|sdkVersion):'26'" "$evidence/$label-badging.txt"
  grep -Fq "targetSdkVersion:'35'" "$evidence/$label-badging.txt"
  if grep -qi application-debuggable "$evidence/$label-badging.txt"; then exit 1; fi
  "$tools/zipalign" -c -p 4 "$apk"
  sha256sum "$apk" >> "$evidence/apk-digests.txt"
}
verify "$baseline" 7 2.2.2 baseline
verify "$candidate" 8 2.2.4 candidate
adb() { command adb -s "$serial" "$@"; }
[[ "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1 || "$(adb shell getprop ro.boot.qemu | tr -d '\r')" = 1 ]]
[[ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = 1 ]]
if adb shell pm path "$pkg" | grep -q '^package:'; then
  echo 'Refusing a pre-existing emulator workspace' >&2; exit 1
fi
capture_failure() {
  local status=$?
  if [ "$status" -ne 0 ]; then
    adb exec-out screencap -p > "$evidence/failure.png" || true
    adb logcat -d -s AndroidRuntime > "$evidence/failure-runtime.txt" || true
  fi
}
trap capture_failure EXIT
adb shell cmd connectivity airplane-mode enable
adb shell svc wifi disable
adb shell svc data disable
[[ "$(adb shell settings get global airplane_mode_on | tr -d '\r')" = 1 ]]
launch() {
  adb shell am start -W -n "$pkg/io.github.gaganaweerakoon.studyflow.MainActivity" > "$evidence/$1-launch.txt"
  grep -q '^Status: ok' "$evidence/$1-launch.txt"
}
dump() {
  adb shell rm -f /sdcard/recovery-qa.xml
  adb shell uiautomator dump /sdcard/recovery-qa.xml >/dev/null &&
    adb exec-out cat /sdcard/recovery-qa.xml > "$evidence/ui.xml"
}
locate() {
  python3 - "$evidence/ui.xml" "$1" "${2:-}" "${3:-$pkg}" <<'PYTHON'
import re, sys, xml.etree.ElementTree as ET
for node in ET.parse(sys.argv[1]).iter('node'):
    a = node.attrib
    if a.get('package') != sys.argv[4]:
        continue
    if sys.argv[3] and not a.get('class', '').endswith(sys.argv[3]):
        continue
    if any(re.fullmatch(sys.argv[2], a.get(key, ''), re.I)
           for key in ('text', 'content-desc')):
        l, t, r, b = map(int, re.findall(r'\d+', a['bounds']))
        if r > l and b > t:
            print((l+r)//2, (t+b)//2)
            sys.exit(0)
sys.exit(1)
PYTHON
}
# The prior run screenshot/XML prove Pixel Launcher ANR obstructed StudyFlow's
# visible welcome UI. Recover only that Android-owned launcher modal; never
# dismiss a StudyFlow ANR or a generic system dialog. At most two recoveries.
launcher_anrs=0
recover_launcher_anr() {
  local coords
  locate "Pixel Launcher isn't responding" TextView android >/dev/null || return 1
  if (( launcher_anrs >= 2 )); then
    echo 'Repeated launcher ANR; failing rather than masking further errors' >&2
    return 2
  fi
  launcher_anrs=$((launcher_anrs+1))
  local action=Wait
  if (( launcher_anrs == 2 )); then action='Close app'; fi
  coords="$(locate "$action" Button android)" || return 2
  cp "$evidence/ui.xml" "$evidence/launcher-anr-$launcher_anrs.xml"
  adb exec-out screencap -p > "$evidence/launcher-anr-$launcher_anrs.png"
  echo "Observed exact Android-owned Pixel Launcher ANR; selecting $action" >&2
  read -r x y <<< "$coords"
  adb shell input tap "$x" "$y"
}
find_ui() {
  local coords recovery
  located=
  for ((i=0;i<18;i++)); do
    if dump; then
      if coords="$(locate "$1" "${2:-}")"; then
        located="$coords"
        return
      fi
      recovery=0
      recover_launcher_anr || recovery=$?
      if (( recovery == 2 )); then return 1; fi
    fi
    sleep 1
  done
  echo "Visible UI selector not found: $1" >&2
  return 1
}
tap() {
  local x y
  find_ui "$1" "${2:-}"
  read -r x y <<< "$located"
  adb shell input tap "$x" "$y"
}
capture() { adb exec-out screencap -p > "$evidence/$1.png"; }
adb install "$baseline" | tee "$evidence/v7-install.txt"
launch v7
find_ui 'Continue without pairing'
capture v7-welcome-unobstructed
tap 'Continue without pairing'
tap 'Skip for now'
tap 'Tasks'
tap 'Add task'
tap '.*' EditText
record="RecoveryQaTask${GITHUB_RUN_ID:-$(date +%s)}"
adb shell input text "$record"
adb shell input keyevent 4
if ! dump || ! locate 'Save task' >/dev/null; then
  # Editor content may overflow the viewport; scroll inside this disposable phone.
  read -r width height < <(adb shell wm size | tail -1 | grep -Eo '[0-9]+x[0-9]+' | tr x ' ')
  adb shell input swipe "$((width/2))" "$((height*3/4))" "$((width/2))" "$((height/4))" 350
fi
tap 'Save task'
find_ui "$record" >/dev/null
capture v7-saved
adb shell am force-stop "$pkg"
launch v7-restart
tap 'Tasks';
find_ui "$record" >/dev/null
before_uid="$(adb shell pm list packages -U "$pkg" | tr -d '\r')"
[[ "$before_uid" == "package:$pkg uid:"* ]]
adb shell am force-stop "$pkg"
adb install -r "$candidate" | tee "$evidence/v8-upgrade.txt"
after_uid="$(adb shell pm list packages -U "$pkg" | tr -d '\r')"
[[ "$after_uid" == "$before_uid" ]]
adb shell dumpsys package "$pkg" > "$evidence/v8-installed-package.txt"
grep -Eq '^[[:space:]]+versionCode=8([[:space:]]|$)' "$evidence/v8-installed-package.txt"
launch v8
tap 'Tasks';
find_ui "$record" >/dev/null
capture v8-preserved
adb shell am force-stop "$pkg"
launch v8-restart
tap 'Tasks';
find_ui "$record" >/dev/null
printf 'The verified Recovery v7 APK upgraded in place to signed 2.2.4 (code 8), offline on API 35. The same synthetic task survived a force-stop before and after the upgrade.\n' | tee "$evidence/native-summary.txt"
