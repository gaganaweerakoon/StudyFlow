"""Exercise the actual public updater in a fresh GitHub-hosted Windows VM."""
import hashlib
import json
import os
from pathlib import Path
import sqlite3
import subprocess
import sys
import time
import urllib.request

assert os.name == "nt" and os.environ.get("GITHUB_ACTIONS") == "true"
assert os.environ.get("GITHUB_REPOSITORY") == "gaganaweerakoon/StudyFlow"
sys.stdout.reconfigure(errors="backslashreplace")
from pywinauto import Desktop

root = "https://github.com/gaganaweerakoon/StudyFlow/releases/"
local = Path(os.environ["LOCALAPPDATA"])
dest = local / "StudyFlow Offline"
exe = dest / "studyflow.exe"
setup = Path(os.environ["RUNNER_TEMP"]) / "baseline-setup.exe"
version = json.loads(Path("src-tauri/tauri.conf.json").read_text())["version"]
name = "StudyFlow-Offline_2.0.2_x64-setup.exe"
expected = json.loads(Path("tests/windows-updater/releases.json").read_text())["2.0.2"][name][1]
urllib.request.urlretrieve(root + "download/v2.0.2/" + name, setup)
assert hashlib.sha256(setup.read_bytes()).hexdigest() == expected
# NSIS requires the final /D= path unquoted, including when it contains spaces.
subprocess.run(f'"{setup}" /S /D={dest}', check=True, timeout=90)
assert exe.exists()
old = hashlib.sha256(exe.read_bytes()).hexdigest()
for attempt in range(25):
    try:
        with urllib.request.urlopen(root + "latest/download/latest.json", timeout=10) as f:
            manifest = json.load(f)
        if manifest["version"] == version:
            break
    except OSError:
        pass
    time.sleep(5)
else:
    raise RuntimeError("Public updater manifest did not refresh")
desktop = Desktop(backend="uia")
app = subprocess.Popen([str(exe)])
def wait_for(fn, seconds=45):
    end = time.monotonic() + seconds
    while time.monotonic() < end:
        try:
            result = fn()
            if result:
                return result
        except Exception:
            pass
        time.sleep(1)
    raise TimeoutError("Expected Windows updater state did not appear")

window = wait_for(lambda: next(w for w in desktop.windows() if w.process_id()==app.pid and w.window_text()))
window.set_focus()
def find(text):
    # The category button includes its description and an optional New badge.
    if text == "Updates & About":
        return next((x for x in window.descendants(control_type="Button")
                     if x.window_text().strip().startswith(text)), None)
    return next((x for x in window.descendants() if x.window_text().strip().lower()==text.lower()),None)
def click(text):
    control = wait_for(lambda: find(text))
    try:
        control.invoke()
    except Exception:
        control.click_input()
    print("Activated", text, flush=True)
    time.sleep(1)

try:
    wait_for(lambda: find("Dashboard"))
    click("Settings")
    if not find("Check for updates"):
        click("Updates & About")
    wait_for(lambda: find("Download Update") or find("Check for updates"))
    if not find("Download Update"):
        click("Check for updates")
    click("Download Update")
    wait_for(lambda: find("Restart & Update"), 90)
    print("Installed 2.0.2 verified the downloaded signature", flush=True)
    click("Restart & Update")
    app.wait(timeout=90)
    wait_for(lambda: exe.exists() and hashlib.sha256(exe.read_bytes()).hexdigest()!=old, 100)
    def check_version():
        current = subprocess.check_output(["powershell","-NoProfile","-Command",
            f"(Get-Item -LiteralPath '{exe}').VersionInfo.ProductVersion"], text=True).strip()
        return current == version or current.startswith(version + ".")
    wait_for(check_version, 60)
    print("Verified in-app installation of", version, flush=True)
    data = local / "io.github.gaganaweerakoon.studyflowoffline"
    backup = next(data.glob(f"StudyFlow-pre-update-{version}-*.studyflow.sqlite"))
    with sqlite3.connect(backup.as_uri() + "?mode=ro", uri=True) as db:
        assert db.execute("PRAGMA integrity_check").fetchone() == ("ok",)
    print("Verified pre-update SQLite backup integrity", flush=True)
except Exception:
    if app.poll() is None:
        print([x.window_text()[:70] for x in window.descendants() if x.window_text()][:140])
    raise
