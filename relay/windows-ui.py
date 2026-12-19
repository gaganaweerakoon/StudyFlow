"""Only run via windows.mjs on a new Windows runner. Stdout is a private pipe."""
import json
import sqlite3
import socket
from contextlib import contextmanager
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
        or Path(sys.argv[1]) != Path('src-tauri/target/release/studyflow.exe').resolve()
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


@contextmanager
def relay_outage():
    # Only inside the disposable runner guarded above. Block one hostname while
    # the driver is idle. No proxy, interception, listener or change to TLS.
    hostname = 'studyflow-connect.gaganaweerakoon.workers.dev'
    hosts = Path(os.environ['SystemRoot']) / 'System32/drivers/etc/hosts'
    marker = ('\r\n127.0.0.1 ' + hostname + '\r\n::1 ' + hostname + '\r\n').encode('ascii')
    original = hosts.read_bytes()
    if hostname.encode('ascii') in original:
        raise RuntimeError('Unexpected relay override')

    def flush():
        subprocess.run(['ipconfig.exe', '/flushdns'], check=True, stdout=subprocess.DEVNULL)

    def loopback_only():
        return all(item[4][0] in ('127.0.0.1', '::1') for item in socket.getaddrinfo(hostname, 443))

    try:
        with hosts.open('ab') as out:
            out.write(marker)
        flush()
        if not loopback_only():
            raise RuntimeError('Outage simulation unavailable')
        try:
            socket.create_connection((hostname, 443), timeout=2).close()
        except OSError:
            pass
        else:
            raise RuntimeError('Expected no local HTTPS listener')
        log('PASS relay unreachable from the disposable runner')
        yield
    finally:
        current = hosts.read_bytes()
        if marker in current:
            hosts.write_bytes(current.replace(marker, b'', 1))
        flush()
        if hosts.read_bytes() != original or loopback_only():
            raise RuntimeError('Runner resolution was not restored')
        log('PASS original host resolution restored')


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


root = Path(os.environ['LOCALAPPDATA']) / 'io.github.gaganaweerakoon.studyflowoffline'
database = root / 'studyflow.sqlite'


def seed():
    # Exclusive creation also prevents an accidental write over an existing profile.
    root.mkdir(exist_ok=False)
    data = dict(
        subjects=[dict(id='chem', name='Chemistry', code='CHEM', icon='flask', color='#4060ac',
                       units=[], chapters=[])],
        tasks=[dict(id='t', subjectId='chem', title='Ionic bonds', status='todo', priority='medium',
                    dueDate='2026-01-02', dueLabel='Friday', description='', estimatedMinutes=30, subtasks=[])],
        goals=[], notes=[],
        sessions=[dict(id='s', subjectId='chem', title='Bond revision', status='upcoming',
                       date='2026-01-02', dayIndex=4, startHour=14, durationHours=1, blockType='study')],
        focusHistory=[dict(id='f', subjectId='chem', taskTitle='Ions', durationMinutes=20,
                           completedAt='2026-01-02', mode='Custom', qualityRating=0)],
        preferences=dict(localBackupAuto=False, calendarZone='Asia/Colombo'))
    with sqlite3.connect(database) as db:
        db.execute('CREATE TABLE documents (name TEXT PRIMARY KEY, revision INTEGER NOT NULL CHECK (revision > 0), data TEXT NOT NULL CHECK (json_valid(data))) STRICT')
        db.execute('PRAGMA user_version=1')
        db.execute("INSERT INTO documents VALUES('workspace',1,?)", (json.dumps(data),))


def verify_disk(expected):
    with sqlite3.connect(database.as_uri() + '?mode=ro', uri=True) as db:
        data = json.loads(db.execute("SELECT data FROM documents WHERE name='workspace'").fetchone()[0])
    notes = data.get('notes', [])
    receipts = list(data.get('pipWriteReceipts', {}).values())
    if len(notes) != expected or len(receipts) != expected:
        raise RuntimeError('Wrong number of durable records')
    if expected:
        note = notes[0]
        if (note['subjectId'] != 'chem' or note['title'] != 'Ions'
                or note['content'] != 'Atoms with a charge' or 'ChatGPT' not in note['tags']
                or receipts[0]['link']['itemId'] != note['id'] or not receipts[0]['noteHash']):
            raise RuntimeError('Note and receipt do not match')
    log('PASS SQLite notes and matching receipts: ' + str(expected))


def remove():
    click('Disconnect & remove')
    find('Optional download')
    time.sleep(2)
    exchange('removed')


def pair():
    click('Download & connect')
    find('Ready to pair')
    exchange(wait_for(challenge))
    find('Connected on this PC')


try:
    seed()
    launch()
    find('Optional download')
    click('Study Planner')
    click('Tasks')
    settings()
    pair()
    exchange('readonly')
    verify_disk(0)
    remove()
    log('Enable note creation on this test machine')
    toggle = wait_for(lambda: next((x for x in window.descendants(control_type='CheckBox')
                                   if 'Also allow ChatGPT' in x.window_text()), None))
    if toggle.get_toggle_state() != 0:
        raise RuntimeError('Write permission must default to off')
    toggle.toggle()
    wait_for(lambda: toggle.get_toggle_state() == 1)
    pair()
    exchange('save')
    verify_disk(1)
    stop()
    verify_disk(1)
    with relay_outage():
        try:
            launch()
            find('Connection interrupted.')
            click('Study Planner')
            click('Tasks')
            click('Focus Timer')
            verify_disk(1)
            log('PASS local navigation and durable data with relay unavailable')
        finally:
            stop()
    launch()
    find('Connected on this PC')
    exchange('replay')
    verify_disk(1)
    remove()
    stop()
    launch()
    find('Optional download')
    verify_disk(1)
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
