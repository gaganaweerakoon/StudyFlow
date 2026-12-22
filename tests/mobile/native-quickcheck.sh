#!/usr/bin/env bash
# Run on a disposable Android emulator only. Never targets a physical device.
set -Eeuo pipefail
: "${QA_ADB:=adb}"
: "${QA_AAPT:=aapt}"
: "${QA_APKSIGNER:=apksigner}"
: "${ANDROID_SERIAL:?Specify the disposable emulator serial explicitly}"
case "$ANDROID_SERIAL" in emulator-[0-9]*) ;; *) echo 'Refusing non-emulator serial' >&2; exit 2 ;; esac
apk=${1:?Provide the debug APK path as argument 1}
evidence=${2:?Provide an output directory for screenshots/logs}
mkdir -p "$evidence"
sha256sum "$apk" | tee "$evidence/sha256.txt"
"$QA_APKSIGNER" verify --verbose --print-certs "$apk" | tee "$evidence/signing.txt"
"$QA_AAPT" dump badging "$apk" | tee "$evidence/badging.txt"
pkg=$(sed -n "s/^package: name='\([^']*\)'.*/\1/p" "$evidence/badging.txt")
component=$(sed -n "s/^launchable-activity: name='\([^']*\)'.*/\1/p" "$evidence/badging.txt")
case "$pkg" in io.github.gaganaweerakoon.studyflow.*) ;; *) echo 'Not a clearly isolated StudyFlow debug APK' >&2; exit 2 ;; esac
[[ -n "$component" ]]
adb() { command "$QA_ADB" -s "$ANDROID_SERIAL" "$@"; }
[ "$(adb shell getprop ro.boot.qemu | tr -d '\r')" = 1 ] || [ "$(adb shell getprop ro.kernel.qemu | tr -d '\r')" = 1 ]
[[ "$(adb shell getprop sys.boot_completed | tr -d '\r')" = 1 ]]
if adb shell pm path "$pkg" | grep -q '^package:'; then
  echo 'Refusing to overwrite pre-existing emulator profile' >&2
  exit 2
fi
adb shell cmd connectivity airplane-mode enable
trap 'adb shell cmd connectivity airplane-mode disable >/dev/null' EXIT
adb shell svc wifi disable
adb shell svc data disable
[[ "$(adb shell settings get global airplane_mode_on | tr -d '\r')" = 1 ]]
adb install "$apk" | tee "$evidence/install.txt"
adb shell am start -W -n "$pkg/$component" | tee "$evidence/cold-start.txt"
grep -q '^Status: ok' "$evidence/cold-start.txt"
[[ -n "$(adb shell pidof "$pkg" | tr -d '\r')" ]]
if [[ "${QA_PERSISTENCE:-0}" = 1 ]]; then
  pid=$(adb shell pidof "$pkg" | tr -d '\r')
  adb forward tcp:9223 "localabstract:webview_devtools_remote_$pid"
  QA_EVIDENCE="$evidence" node tests/mobile/setup-native.mjs
fi
tap() {
  local xml=$1 regex=$2 kind=${3:-}
  local coords
  coords=$(python3 - "$xml" "$regex" "$kind" <<'PYXML'
import re
import sys
import xml.etree.ElementTree as ET

path, pattern, kind = sys.argv[1:]
for node in ET.parse(path).iter('node'):
    bits = node.attrib
    if kind and not bits.get('class', '').endswith(kind):
        continue
    if not any(re.fullmatch(pattern, bits.get(k, ''), re.I)
               for k in ('text', 'content-desc')):
        continue
    left, top, right, bottom = map(int, re.findall(r'\d+', bits['bounds']))
    if right > left and bottom > top:
        print((left + right) // 2, (top + bottom) // 2)
        break
else:
    raise SystemExit(1)
PYXML
  ) || return 1
  read -r left top <<<"$coords"
  adb shell input tap "$left" "$top"
}
ready='(text|content-desc)="(Today|Add task|Home|Pip|Tasks|Ready to study\?|Start focus|Quick focus)"'
for i in $(seq 1 15); do
  if adb shell uiautomator dump /sdcard/studyflow-qa.xml >/dev/null &&
     adb exec-out cat /sdcard/studyflow-qa.xml > "$evidence/first-launch.xml" &&
     grep -Eq "$ready" "$evidence/first-launch.xml"; then break; fi
  if grep -Fq 'Pixel Launcher isn' "$evidence/first-launch.xml" && grep -Fq 'package="android"' "$evidence/first-launch.xml"; then
    echo 'Disposable Android emulator launcher is busy. Selecting Wait.'
    tap "$evidence/first-launch.xml" Wait || true
  fi
  sleep 2
done
adb exec-out screencap -p > "$evidence/first-launch.png"
grep -Eq "$ready" "$evidence/first-launch.xml"
if grep -qi 'Could not open phone storage' "$evidence/first-launch.xml"; then
  echo 'Standalone storage failed' >&2
  exit 1
fi
# Optional route: an independently verifiable synthetic write on the disposable
# profile. Keep APK install/launch evidence even if the UI selectors change.
record="QApersistence$(date +%s)"
dump() {
  adb shell uiautomator dump /sdcard/studyflow-qa.xml >/dev/null &&
  adb exec-out cat /sdcard/studyflow-qa.xml > "$1"
}
save_attempt=false
if [[ "${QA_PERSISTENCE:-0}" = 1 ]]; then
  if ! tap "$evidence/first-launch.xml" 'Add task|New task'; then
    if tap "$evidence/first-launch.xml" Tasks &&
       dump "$evidence/tasks.xml"; then
      tap "$evidence/tasks.xml" 'Add task|New task' || true
    fi
  fi
  if dump "$evidence/edit-task.xml" &&
     tap "$evidence/edit-task.xml" '.*' EditText &&
     adb shell input text "$record" &&
     adb shell input keyevent 4 &&
     dump "$evidence/task-filled.xml" &&
     grep -Fq "$record" "$evidence/task-filled.xml" &&
     tap "$evidence/task-filled.xml" 'Save task'; then
    for i in 1 2 3; do
      sleep 1
      if dump "$evidence/saved-task.xml" &&
         grep -Fq "$record" "$evidence/saved-task.xml" &&
         ! grep -Eq '(text|content-desc)="Save task"' "$evidence/saved-task.xml"; then
        save_attempt=true
        break
      fi
    done
  fi
fi
adb shell am force-stop "$pkg"
adb shell am start -W -n "$pkg/$component" | tee "$evidence/restart.txt"
grep -q '^Status: ok' "$evidence/restart.txt"
[[ -n "$(adb shell pidof "$pkg" | tr -d '\r')" ]]
adb logcat -d -s AndroidRuntime > "$evidence/android-runtime.txt"
echo 'Verified installation, airplane-mode cold launch, and process relaunch.' | tee "$evidence/native-summary.txt"
if [[ "$save_attempt" = true ]]; then
  for i in 1 2 3; do
    sleep 1
    if dump "$evidence/restarted-task.xml"; then
      if grep -Fq "$record" "$evidence/restarted-task.xml"; then break; fi
      tap "$evidence/restarted-task.xml" Tasks || true
    fi
  done
  if grep -Fq "$record" "$evidence/restarted-task.xml" 2>/dev/null; then
    echo 'Verified synthetic task persisted after force-stop and relaunch.' | tee -a "$evidence/native-summary.txt"
    adb exec-out screencap -p > "$evidence/task-after-restart.png"
  else
    echo 'Persistence NOT VERIFIED: saved record not found after restart.' | tee -a "$evidence/native-summary.txt"
  fi
elif [[ "${QA_PERSISTENCE:-0}" = 1 ]]; then
  echo 'Persistence NOT VERIFIED: could not confirm initial save via emulator UI.' | tee -a "$evidence/native-summary.txt"
fi
