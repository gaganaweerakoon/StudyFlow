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
from installer_window import app_window
from upgrade_fixture import seed, verify, workspace

root = "https://github.com/gaganaweerakoon/StudyFlow/releases/"
local = Path(os.environ["LOCALAPPDATA"])
dest = local / "StudyFlow Offline"
exe = dest / "studyflow.exe"
setup = Path(os.environ["RUNNER_TEMP"]) / "baseline-setup.exe"
config = json.loads(Path("src-tauri/tauri.offline.conf.json").read_text(encoding="utf-8-sig"))
version = config['version']
title = config['app']['windows'][0]['title']
baseline = os.environ['BASELINE']
assert baseline in ('2.0.2', '2.1.0', '2.1.1', '2.1.2', '2.1.3', '2.1.4', '2.1.5', '2.1.6', '2.1.7', '2.2.0', '2.2.1', '2.2.2', '2.2.3', '2.2.4', '2.2.5', '2.2.6', '2.2.7', '2.3.0', '2.4.0', '2.4.1', '2.5.0')
candidate = os.environ.get('CANDIDATE')
name = f"StudyFlow-Offline_{baseline}_x64-setup.exe"
length, expected = json.loads(Path("tests/windows-updater/releases.json").read_text())[baseline][name]
urllib.request.urlretrieve(root + "download/v" + baseline + "/" + name, setup)
assert setup.stat().st_size == length and hashlib.sha256(setup.read_bytes()).hexdigest() == expected
with urllib.request.urlopen(root + 'download/v' + baseline + '/SHA256SUMS.txt') as f:
    assert expected + '  ' + name in f.read().decode('utf-8-sig').splitlines()
data = local / "io.github.gaganaweerakoon.studyflowoffline"
live = data / 'studyflow.sqlite'
fixed = local / 'StudyFlow/Backups/StudyFlow-Backup.studyflow.sqlite'
assert not live.exists() and not fixed.exists() and not exe.exists()
fixture = workspace(baseline)
seed(live, fixture)
# NSIS requires the final /D= path unquoted, including when it contains spaces.
subprocess.run(f'"{setup}" /S /D={dest}', check=True, timeout=90)
assert exe.exists()
old = hashlib.sha256(exe.read_bytes()).hexdigest()
if not candidate:
    for attempt in range(25):
        try:
            with urllib.request.urlopen(root + "latest/download/latest.json", timeout=10) as f:
                manifest = json.load(f)
            if manifest["version"] == version:
                assert manifest['platforms']['windows-x86_64']['url'] == root + f'download/v{version}/StudyFlow-Offline_{version}_x64-setup.exe'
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

window = wait_for(lambda: app_window(desktop, app.pid))
print("Opened baseline", baseline, ascii(window.window_text()), window.rectangle(), flush=True)
window.set_focus()
def find(text):
    # The category button includes its description and an optional New badge.
    if text == "Download Update":
        return next((x for x in window.descendants(control_type="Button")
                     if x.window_text().strip().startswith(("Download Update", "Download full installer"))), None)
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

def open_updates():
    click("Settings")
    if not find("Check for updates"):
        click("Updates & About")


def check_version(expected_version):
    current = subprocess.check_output(["powershell", "-NoProfile", "-Command",
        f"(Get-Item -LiteralPath '{exe}').VersionInfo.ProductVersion"], text=True).strip()
    return current == expected_version or current.startswith(expected_version + ".")


try:
    assert check_version(baseline)
    relay = dest / 'studyflow-relay'
    bundled = [relay / file for file in ('node.exe', 'relay.cjs', 'NOTICES.txt')]
    if baseline == '2.1.4':
        assert all(file.is_file() for file in bundled)

    wait_for(lambda: find("Dashboard"))
    verify(live, fixture)
    if candidate:
        window.close()
        app.wait(timeout=45)
        subprocess.run(f'"{candidate}" /S /D={dest}', check=True, timeout=90)
        app = subprocess.Popen([str(exe)])
    else:
        open_updates()
        wait_for(lambda: find("Download Update") or find("Check for updates"))
        if not find("Download Update"):
            click("Check for updates")
        click("Download Update")
        wait_for(lambda: find("Restart & Update"), 90)
        print("Installed", baseline, "accepted the downloaded signature", flush=True)
        click("Restart & Update")
        app.wait(timeout=90)
        # Only the old executable determines this path.
        if baseline in ('2.1.1', '2.1.2', '2.1.3', '2.1.4', '2.1.5', '2.1.6', '2.1.7', '2.2.0', '2.2.1', '2.2.2', '2.2.3', '2.2.4', '2.2.5', '2.2.6', '2.2.7', '2.3.0', '2.4.0', '2.4.1', '2.5.0'):
            backup = fixed.parent / 'Safety' / 'StudyFlow-pre-update.studyflow.sqlite'
            wait_for(backup.is_file)
        else:
            backup = wait_for(lambda: next(data.glob(f"StudyFlow-pre-update-{version}-*.studyflow.sqlite")))
        verify(backup, fixture)
    wait_for(lambda: exe.exists() and hashlib.sha256(exe.read_bytes()).hexdigest()!=old, 100)
    wait_for(lambda: check_version(version), 60)
    # A public upgrade must relaunch by itself. Never launch it here to mask a failure.
    # A manually launched candidate has an exact process identity. Its title
    # can change during startup and may contain non-ASCII characters.
    if candidate:
        window = wait_for(lambda: app_window(desktop, app.pid), 90)
        print('Opened installed candidate', ascii(window.window_text()), flush=True)
    else:
        window = wait_for(lambda: next(w for w in desktop.windows()
            if w.window_text() == title and w.process_id() != app.pid), 90)
    window.set_focus()
    wait_for(lambda: find("Dashboard"))
    assert not find('Sign in with Google')
    assert not any(file.exists() for file in bundled), 'Retired relay files remain'
    print('Verified no bundled relay files remain', flush=True)
    verify(live, fixture)
    wait_for(lambda: fixed.exists() and verify(fixed, fixture))
    if not candidate:
        verify(backup, fixture)
        if find("Close What's New dialog"):
            click("Close What's New dialog")
        open_updates()
        click('Check for updates')
        wait_for(lambda: find('StudyFlow v' + version + ' is up to date'))
        assert not find('Download Update')
    print('Verified', baseline, 'to', version, 'via', 'candidate installer' if candidate else 'public in-app upgrade', flush=True)
except Exception:
    print('Windows upgrade failed for', baseline, 'exit status', app.poll(), flush=True)
    try:
        print('Synthetic window controls', [x.window_text()[:80] for x in window.descendants() if x.window_text()][:16])
    except Exception:
        print('The selected window is no longer accessible.')
    raise
