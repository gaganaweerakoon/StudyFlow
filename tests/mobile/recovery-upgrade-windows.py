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
BASE_HASH = "45bc09c956253d0ac5ee41c0573fef5dc22fa83d9ef080abd5a71ca3f6ad284f"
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
def wait_ui(label, cls="", tap=False, budget=50):
    global launcher_anrs
    deadline = time.monotonic() + budget
    while time.monotonic() < deadline:
        root = dump()
        if root is not None:
            coord = locate(root, label, cls)
            if coord:
                if tap:
                    adb("shell", "input", "tap", *map(str, coord))
                return True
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
    baseline = pathlib.Path("signed") / "Recovery-v8.apk"
    candidate = pathlib.Path("signed") / "StudyFlow-Android-Recovery.apk"
    candidate_hash = hashlib.sha256(candidate.read_bytes()).hexdigest()
    require(baseline.stat().st_size == 4141601 and hashlib.sha256(baseline.read_bytes()).hexdigest() == BASE_HASH, "Public Recovery v8 size or digest mismatch")
    require((pathlib.Path("signed") / "SHA256SUMS.txt").read_text().split() == [candidate_hash, candidate.name], "Signed candidate digest mismatch")
    verify(baseline, 8, "2.2.4", "v8")
    verify(candidate, 9, "2.2.5", "v9")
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
            adb("shell", "cmd", "connectivity", "airplane-mode", "enable")
            adb("shell", "svc", "wifi", "disable")
            adb("shell", "svc", "data", "disable")
            require(text(adb("shell", "settings", "get", "global", "airplane_mode_on")) == "1", "Guest not in airplane mode")
            before = text(adb("install", baseline, timeout=100))
            require("Success" in before, "v8 install not confirmed")
            write("v8-install.txt", before)
            launch("v8")
            ui("Continue without pairing"); shot("v8-welcome")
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
            ui(marker); shot("v8-saved")
            adb("shell", "am", "force-stop", PKG)
            launch("v8-restart"); ui("Tasks", tap=True); ui(marker)
            uid = text(adb("shell", "pm", "list", "packages", "-U", PKG))
            require(bool(re.fullmatch(re.escape(f"package:{PKG} uid:") + r"\d+", uid)), "v8 UID not found")
            adb("shell", "am", "force-stop", PKG)
            result = text(adb("install", "-r", candidate, timeout=100))
            require("Success" in result, "v9 in-place install not confirmed")
            write("v9-upgrade.txt", result)
            require(text(adb("shell", "pm", "list", "packages", "-U", PKG)) == uid, "App UID changed across upgrade")
            installed = text(adb("shell", "dumpsys", "package", PKG))
            write("v9-installed-package.txt", installed)
            require(bool(re.search(r"^\s+versionCode=9(?:\s|$)", installed, re.M)), "Version code 9 not installed")
            launch("v9"); ui("Tasks", tap=True); ui(marker); shot("v9-preserved")
            adb("shell", "am", "force-stop", PKG)
            launch("v9-restart"); ui("Tasks", tap=True); ui(marker); shot("v9-restarted")
            summary = "The exact signed Recovery 2.2.5 APK (code 9) upgraded public Recovery v8 in-place on a hardware-accelerated Windows-hosted Android 35 emulator; one real offline UI-created task survived before and after upgrade and force-stop."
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
