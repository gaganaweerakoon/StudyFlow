"""Run the Recovery upgrade UI check on a disposable, accelerated hosted Windows VM."""
import hashlib
import os
import pathlib
import re
import subprocess
import sys
import time
import xml.etree.ElementTree as ET

PKG = "io.github.gaganaweerakoon.studyflow.directrecovery"
ACTIVITY = f"{PKG}/io.github.gaganaweerakoon.studyflow.MainActivity"
SIGNER = "c2ce5dfc46f25d8b7bd72bbafc72f52a429a5a2b5723a1e7e5bd59d47f0a3098"
BASE_HASH = "8ad65b9615b34c4c21491669620917a64d51961183aec3241215cc012e0cb713"
SERIAL = "emulator-5554"
AVD = "StudyFlowRecovery"
sdk = pathlib.Path(os.environ["ANDROID_HOME"])
bt = sdk / "build-tools" / "35.0.0"
adb_exe = sdk / "platform-tools" / "adb.exe"
emulator_exe = sdk / "emulator" / "emulator.exe"
marker = f"RecoveryQaTask{os.environ['GITHUB_RUN_ID']}"
out = pathlib.Path("evidence")
out.mkdir(exist_ok=True)

def run(argv, timeout=20, check=True):
    p = subprocess.run([str(x) for x in argv], capture_output=True, timeout=timeout)
    if check and p.returncode:
        raise RuntimeError(f"Command failed ({p.returncode}): {argv!r}\n{p.stderr.decode(errors='replace')[-1200:]}")
    return p

def text(p):
    return p.stdout.decode("utf-8", errors="replace").replace("\r", "").strip()

def adb(*args, timeout=15, check=True):
    return run([adb_exe, "-s", SERIAL, *args], timeout, check)

def write(name, content):
    if isinstance(content, bytes):
        (out / name).write_bytes(content)
    else:
        (out / name).write_text(content, encoding="utf-8")

def require(ok, message):
    if not ok:
        raise RuntimeError(message)

def verify(apk, code, version, label):
    os.environ["PATH"] = f"{bt};" + os.environ["PATH"]
    signature = text(run(["cmd.exe", "/d", "/c", "apksigner.bat", "verify", "--verbose", "--print-certs", apk]))
    write(f"{label}-signing.txt", signature)
    require(re.findall(r"^Signer #[0-9]+ certificate SHA-256 digest: ([0-9a-f]+)$", signature, re.M) == [SIGNER], f"Unexpected signer: {label}")
    badging = text(run([bt / "aapt2.exe", "dump", "badging", apk]))
    write(f"{label}-badging.txt", badging)
    require(f"package: name='{PKG}' versionCode='{code}' versionName='{version}'" in badging, f"Unexpected APK package/version: {label}")
    require(bool(re.search(r"^(?:minSdkVersion|sdkVersion):'26'$", badging, re.M)) and "targetSdkVersion:'35'" in badging, f"Unexpected SDK: {label}")
    require("application-debuggable" not in badging.lower(), f"Debuggable APK: {label}")
    run([bt / "zipalign.exe", "-c", "-p", "4", apk])

def shot(name):
    png = adb("exec-out", "screencap", "-p").stdout
    require(png.startswith(b"\x89PNG\r\n\x1a\n"), "No valid screenshot")
    write(f"{name}.png", png)

def launch(label):
    result = text(adb("shell", "am", "start", "-W", "-n", ACTIVITY, timeout=40))
    write(f"{label}-launch.txt", result)
    require("Status: ok" in result, f"Activity start failed: {label}")

def dump():
    adb("shell", "rm", "-f", "/sdcard/recovery-qa.xml")
    if adb("shell", "uiautomator", "dump", "/sdcard/recovery-qa.xml", check=False).returncode:
        return None
    xml = adb("exec-out", "cat", "/sdcard/recovery-qa.xml", check=False)
    if xml.returncode or not xml.stdout:
        return None
    try:
        root = ET.fromstring(xml.stdout)
    except ET.ParseError:
        return None
    write("last-ui.xml", xml.stdout)
    return root

def locate(root, label, cls="", pkg=PKG):
    for node in root.iter("node"):
        a = node.attrib
        if a.get("package") != pkg or not a.get("class", "").endswith(cls):
            continue
        if any(re.fullmatch(label, a.get(k, ""), re.I) for k in ("text", "content-desc")):
            bounds = re.findall(r"\d+", a["bounds"])
            if len(bounds) == 4:
                l, t, r, b = map(int, bounds)
                if r > l and b > t:
                    return (l+r)//2, (t+b)//2
    return None

launcher_anrs = 0
sdk_setup_anrs = 0
def wait_ui(label, cls="", tap=False, budget=50):
    global launcher_anrs, sdk_setup_anrs
    deadline = time.monotonic() + budget
    while time.monotonic() < deadline:
        root = dump()
        if root is not None:
            coord = locate(root, label, cls)
            if coord:
                if tap:
                    adb("shell", "input", "tap", *map(str, coord))
                return True
            # The previously verified screenshot exposed this exact Android-owned
            # modal on a Google APIs test guest, with StudyFlow's UI behind it.
            # Dismiss that unrelated setup package only once, never a StudyFlow ANR.
            if locate(root, r"com\.google\.android\.googlesdksetup isn't responding", "TextView", "android"):
                require(sdk_setup_anrs == 0, "SDK setup ANR recurred on the disposable guest")
                coord = locate(root, "Close app", "Button", "android")
                require(coord is not None, "Exact SDK setup modal close control unavailable")
                sdk_setup_anrs += 1
                write("google-sdk-setup-anr.xml", ET.tostring(root, encoding="utf-8"))
                shot("google-sdk-setup-anr")
                adb("shell", "input", "tap", *map(str, coord))
                airplane = text(adb("shell", "settings", "get", "global", "airplane_mode_on")) == "1"
                wifi_disabled = bool(re.search(r"(?mi)^Wifi is disabled\s*$", text(adb("shell", "cmd", "wifi", "status"))))
                no_default = bool(re.search(r"(?mi)^\s*Active default network:\s*none\s*$", text(adb("shell", "dumpsys", "connectivity"))))
                require(airplane and wifi_disabled and no_default, "Guest lost confirmed offline state after SDK setup close")
                write("google-sdk-setup-recovery.txt", "Closed the exact Android-owned SDK setup ANR once; airplane mode, disabled Wi-Fi and no default network confirmed.\n")
                time.sleep(1)
                continue
            if locate(root, "Pixel Launcher isn't responding", "TextView", "android"):
                require(launcher_anrs < 2, "Repeated Pixel Launcher ANR blocked verification")
                action = ("Wait", "Close app")[launcher_anrs]
                launcher_anrs += 1
                coord = locate(root, action, "Button", "android")
                require(coord is not None, "Exact launcher modal button unavailable")
                shot(f"pixel-launcher-anr-{launcher_anrs}")
                adb("shell", "input", "tap", *map(str, coord))
        time.sleep(1)
    return False

def ui(label, cls="", tap=False):
    require(wait_ui(label, cls, tap), f"Visible StudyFlow control not found: {label}")

def main():
    require(sys.platform == "win32" and os.environ.get("RUNNER_ENVIRONMENT") == "github-hosted", "Disposable Windows hosted runner required")
    baseline = pathlib.Path("signed") / "Recovery-v9.apk"
    candidate = pathlib.Path("signed") / "StudyFlow-Android-Recovery.apk"
    candidate_hash = hashlib.sha256(candidate.read_bytes()).hexdigest()
    require(baseline.stat().st_size == 4141601 and hashlib.sha256(baseline.read_bytes()).hexdigest() == BASE_HASH, "Public Recovery v9 size or digest mismatch")
    require((pathlib.Path("signed") / "SHA256SUMS.txt").read_text().split() == [candidate_hash, candidate.name], "Signed candidate digest mismatch")
    verify(baseline, 9, "2.2.5", "v9")
    verify(candidate, 10, "2.2.6", "v10")
    write("apk-digests.txt", f"{BASE_HASH}  {baseline.name}\n{candidate_hash}  {candidate.name}\n")
    print(text(run([emulator_exe, "-accel-check"])), flush=True)
    with (out / "emulator.log").open("wb") as stdout, (out / "emulator.err").open("wb") as stderr:
        emu = subprocess.Popen([str(emulator_exe), "-avd", AVD, "-port", "5554", "-no-window", "-no-audio", "-no-snapshot", "-no-boot-anim", "-gpu", "swiftshader_indirect", "-memory", "2048", "-cores", "2", "-accel", "on"], stdout=stdout, stderr=stderr)
        try:
            deadline = time.monotonic() + 540
            while time.monotonic() < deadline:
                require(emu.poll() is None, "Accelerated emulator exited during boot")
                try:
                    if text(adb("shell", "getprop", "sys.boot_completed", timeout=6, check=False)) == "1":
                        break
                except subprocess.TimeoutExpired:
                    pass
                time.sleep(5)
            else:
                raise RuntimeError("Accelerated emulator did not boot in 9 minutes")
            require(any(text(adb("shell", "getprop", prop)) == "1" for prop in ("ro.kernel.qemu", "ro.boot.qemu")), "Expected emulated guest")
            adb("shell", "input", "keyevent", "82")
            require(not text(adb("shell", "pm", "path", PKG, check=False)).startswith("package:"), "A pre-existing workspace is not permitted")
            # sys.boot_completed can precede registration of the telephony binder.
            # Wait for all three required services to answer before the original
            # radio-disable commands. Missing services are never treated as offline.
            ready = 0
            last = {}
            limit = time.monotonic() + 100
            while time.monotonic() < limit and ready < 3:
                require(emu.poll() is None, "Accelerated emulator exited waiting for network services")
                try:
                    last = {}
                    for service in ("phone", "wifi", "connectivity"):
                        status = adb("shell", "service", "check", service, timeout=6, check=False)
                        last[service] = status.returncode == 0 and text(status) == f"Service {service}: found"
                    ready = ready + 1 if all(last.values()) else 0
                except subprocess.TimeoutExpired:
                    ready = 0
                if ready < 3:
                    time.sleep(2)
            write("guest-radio-services.txt", repr(last) + "\n")
            require(ready == 3, "Telephony, Wi-Fi and connectivity binders did not become ready")
            adb("shell", "cmd", "connectivity", "airplane-mode", "enable")
            adb("shell", "svc", "wifi", "disable")
            adb("shell", "svc", "data", "disable")
            offline = False
            limit = time.monotonic() + 45
            while time.monotonic() < limit:
                require(emu.poll() is None, "Accelerated emulator exited while disabling radios")
                try:
                    airplane = text(adb("shell", "settings", "get", "global", "airplane_mode_on", timeout=6)) == "1"
                    wifi = text(adb("shell", "cmd", "wifi", "status", timeout=6))
                    wifi_disabled = bool(re.search(r"(?mi)^Wifi is disabled\s*$", wifi))
                    net = text(adb("shell", "dumpsys", "connectivity", timeout=10))
                    default_off = bool(re.search(r"(?mi)^\s*Active default network:\s*none\s*$", net))
                    offline = airplane and wifi_disabled and default_off
                    if offline:
                        break
                except subprocess.TimeoutExpired:
                    pass
                time.sleep(2)
            require(offline, "Guest did not prove airplane mode, Wi-Fi disabled and no active default network")
            write("guest-offline.txt", "Airplane mode enabled; Wi-Fi and mobile-data disable commands passed; no active default network.\n")
            before = text(adb("install", baseline, timeout=100))
            require("Success" in before, "v9 install not confirmed")
            write("v9-install.txt", before)
            launch("v9")
            ui("Continue without pairing"); shot("v9-welcome")
            ui("Continue without pairing", tap=True)
            ui("Skip for now", tap=True)
            ui("Tasks", tap=True)
            ui("Add task", tap=True)
            ui(".*", "EditText", tap=True)
            adb("shell", "input", "text", marker)
            adb("shell", "input", "keyevent", "4")
            if not wait_ui("Save task", tap=True, budget=5):
                dimensions = text(adb("shell", "wm", "size"))
                width, height = map(int, re.findall(r"(\d+)x(\d+)", dimensions)[-1])
                adb("shell", "input", "swipe", str(width//2), str(height*3//4), str(width//2), str(height//4), "350")
                ui("Save task", tap=True)
            ui("Edit " + re.escape(marker), "Button"); shot("v9-saved")
            adb("shell", "am", "force-stop", PKG)
            launch("v9-restart"); ui("Tasks", tap=True); ui("Edit " + re.escape(marker), "Button")
            uid = text(adb("shell", "pm", "list", "packages", "-U", PKG))
            require(bool(re.fullmatch(re.escape(f"package:{PKG} uid:") + r"\d+", uid)), "v9 UID not found")
            adb("shell", "am", "force-stop", PKG)
            result = text(adb("install", "-r", candidate, timeout=100))
            require("Success" in result, "v10 in-place install not confirmed")
            write("v10-upgrade.txt", result)
            require(text(adb("shell", "pm", "list", "packages", "-U", PKG)) == uid, "App UID changed across upgrade")
            installed = text(adb("shell", "dumpsys", "package", PKG))
            write("v10-installed-package.txt", installed)
            require(bool(re.search(r"^\s+versionCode=10(?:\s|$)", installed, re.M)), "Version code 10 not installed")
            launch("v10"); ui("Tasks", tap=True); ui("Edit " + re.escape(marker), "Button"); shot("v10-preserved")
            adb("shell", "am", "force-stop", PKG)
            launch("v10-restart"); ui("Tasks", tap=True); ui("Edit " + re.escape(marker), "Button"); shot("v10-restarted")
            summary = "The exact signed Recovery 2.2.6 APK (code 10) upgraded public Recovery v9 in-place on a hardware-accelerated Windows-hosted Android 35 emulator; one real offline UI-created task survived before and after upgrade and force-stop."
            write("native-summary.txt", summary + "\n")
            print(summary)
        except Exception:
            for capture in (lambda: shot("failure"), lambda: write("failure-runtime.txt", text(adb("logcat", "-d", "-s", "AndroidRuntime", timeout=8)))):
                try:
                    capture()
                except Exception:
                    pass
            raise
        finally:
            try:
                adb("emu", "kill", timeout=8, check=False)
            except Exception:
                pass
            try:
                emu.wait(timeout=8)
            except subprocess.TimeoutExpired:
                try:
                    run(["taskkill.exe", "/PID", str(emu.pid), "/T", "/F"], timeout=8)
                except Exception:
                    emu.kill()

if __name__ == "__main__":
    main()
