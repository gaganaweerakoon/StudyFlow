"""Only run via windows.mjs on a new Windows runner. Stdout is a private pipe."""
import os
import re
import subprocess
import sys
import time
from pathlib import Path

if (os.environ.get('RUNNER_ENVIRONMENT') != 'github-hosted' or os.name != 'nt'
        or os.environ.get('GITHUB_REPOSITORY') != 'gaganaweerakoon/StudyFlow'
        or os.environ.get('GITHUB_REF') != 'refs/heads/feature/chatgpt-connect'
        or sys.stdout.isatty() or len(sys.argv) != 2
        or Path(sys.argv[1]) != Path('src-tauri/target/debug/studyflow.exe').resolve()
        or (Path(os.environ['LOCALAPPDATA']) / 'io.github.gaganaweerakoon.studyflowoffline').exists()):
    raise SystemExit('Expected an empty disposable runner')

from pywinauto import Desktop

desktop = Desktop(backend='uia')
app = window = None


def log(text):
    print(text, file=sys.stderr, flush=True)


def exchange(message):
    print(message, flush=True)
    if sys.stdin.readline().strip() != 'ok':
        raise RuntimeError('Protocol check failed')


def wait_for(find):
    end = time.monotonic() + 35
    while time.monotonic() < end and app.poll() is None:
        try:
            value = find()
            if value:
                return value
        except Exception:
            pass  # UI Automation elements are replaced as the view changes.
        time.sleep(0.5)
    raise TimeoutError()


def find(label, button=False):
    log(('Click ' if button else 'Wait for ') + label)

    def lookup():
        elements = window.descendants(control_type='Button') if button else window.descendants()
        for el in elements:
            name = el.window_text().strip()
            if name == label or name.startswith(label + ' '):
                return el
        return None

    return wait_for(lookup)


def click(label):
    button = find(label, True)
    try:
        button.invoke()
    except Exception:
        button.click_input()
    time.sleep(0.8)


def settings():
    click('Settings')
    click('Pip')


def launch():
    global app, window
    log('Opening the offline executable')
    app = subprocess.Popen([sys.argv[1]], stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                           stderr=subprocess.DEVNULL)
    window = wait_for(lambda: next((w for w in desktop.windows()
                                   if w.process_id() == app.pid and w.window_text()), None))
    try:
        window.set_focus()
    except Exception:
        pass
    settings()


def stop():
    if app is not None and app.poll() is None:
        try:
            window.close()
            app.wait(timeout=10)
        except Exception:
            app.kill()
            app.wait(timeout=5)
        time.sleep(2)


def challenge():
    for el in window.descendants():
        value = el.window_text().strip()
        if re.fullmatch('[0-9a-f]{24}', value):
            return value


try:
    launch()
    find('Optional download')
    click('Study Planner')
    click('Tasks')
    settings()
    click('Download & connect')
    find('Ready to pair')
    exchange(wait_for(challenge))
    find('Connected on this PC')
    exchange('linked')
    stop()
    launch()
    find('Connected on this PC')
    exchange('linked')
    click('Disconnect & remove')
    find('Optional download')
    time.sleep(2)
    exchange('removed')
    stop()
    launch()
    find('Optional download')
    click('Focus Timer')
    log('PASS removed credential stays absent on reopen')
except Exception as error:
    log('Windows test failed: ' + type(error).__name__)
    if window:
        try:
            labels = [x.window_text() for x in window.descendants()]
            for known in ('Dashboard', 'Settings', 'ChatGPT connection', 'Optional download',
                          'Could not load', 'Could not access Windows', 'Connecting',
                          'Connection interrupted', 'Ready to pair', 'Connected on this PC',
                          'Finishing setup', 'Try again'):
                if any(text.startswith(known) for text in labels):
                    log('Visible: ' + known)
            if any(text.startswith('Disconnect & remove') for text in labels):
                click('Disconnect & remove')
        except Exception:
            pass
    sys.exit(1)
finally:
    stop()
