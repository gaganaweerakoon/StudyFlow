"""Windows release check using the desktop accessibility tree on a disposable VM."""
import os, time, sqlite3, subprocess, json, re, sys

sys.stdout.reconfigure(errors="backslashreplace")
from pathlib import Path
from datetime import date

assert os.name == 'nt' and os.getenv('GITHUB_ACTIONS') == 'true'
from pywinauto import Desktop
from pywinauto.keyboard import send_keys

app = subprocess.Popen([os.environ['TEST_APP']])
desktop = Desktop(backend='uia')


def wait_for(f, timeout=25):
    end = time.time() + timeout
    while time.time() < end:
        try:
            result = f()
            if result:
                return result
        except Exception:
            pass
        time.sleep(0.7)
    raise RuntimeError('Window or element did not appear')


def find(title):
    return wait_for(
        lambda: next(
            (x for x in win.descendants() if x.window_text().strip().lower() == title.lower()),
            None,
        )
    )


def click(title):
    x = find(title)
    try:
        x.invoke()
    except Exception:
        x.click_input()
    time.sleep(1)


try:
    win = wait_for(
        lambda: next(
            (w for w in desktop.windows() if w.process_id() == app.pid and w.window_text()),
            None,
        )
    )
    print('Window', win.window_text())
    win.set_focus()
    find('Dashboard')
    print('Local desktop opened')
    click('Achievements')
    find('Deep Focus Craft')
    click('Pip & titles')
    find('Lantern Scarf')
    print('Achievement cabinet and equipment opened')

    click('AI Assistant')
    click('Set up Gemini for online replies')
    find('Save settings')
    print('Pip chat and settings opened')

    path = Path('test.studyflow.sqlite').resolve()
    sample = dict(
        subjects=[],
        tasks=[],
        goals=[],
        notes=[],
        preferences=dict(name='Test'),
        sessions=[
            dict(
                date=date.today().isoformat(),
                dayIndex=date.today().weekday(),
                title='Sleep',
                status='upcoming',
                startHour=h,
                durationHours=1 if h else 5,
                blockType='sleep',
                subjectId='',
                countsTowardStudy=False,
                recurring=False,
                id=str(h),
            )
            for h in [0, 23]
        ],
    )
    with sqlite3.connect(path) as db:
        db.execute('create table documents(name text primary key,revision integer,data text)')
        db.execute("insert into documents values('workspace',1,?)", (json.dumps(sample),))

    # Navigate to Settings -> Data & Backup -> Branded SQLite Import modal
    click('Settings')
    import winreg
    config = json.loads(Path('src-tauri/tauri.offline.conf.json').read_text())
    with winreg.OpenKey(winreg.HKEY_CURRENT_USER, 'Software\\Classes\\AppUserModelId\\' + config['identifier']) as key:
        assert winreg.QueryValueEx(key, 'DisplayName')[0] == config['productName']
    def notification_tab():
        for item in win.descendants(control_type='Button'):
            if item.window_text().strip() == 'Notifications' and any(
                    sibling.window_text().startswith('Data & Backup') for sibling in item.parent().children()):
                return item
    wait_for(notification_tab).invoke()
    click('Send test notification')
    outcome = wait_for(lambda: next((x.window_text() for x in win.descendants()
                                    if x.window_text().startswith(('Sent to Windows.', 'Windows is blocking alerts.',
                                                                   'Could not send the test.'))), None))
    print('Native notification test:', outcome)
    if outcome.startswith('Sent to Windows.'):
        # Inspect only our fixed test title in this disposable user's history.
        subprocess.run(['powershell.exe', '-NoProfile', '-Command', '''
          $ErrorActionPreference = 'Stop'
          $manager = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
          $id = 'io.github.gaganaweerakoon.studyflowoffline'
          $items = $manager::History.GetHistory($id)
          $found = @($items | Where-Object { $_.Content.GetXml().Contains('StudyFlow test notification') }).Count
          Write-Host "StudyFlow test notifications in Windows history: $found"
        '''],timeout=20)
    if outcome.startswith('Could not send'):
        # Distinguish app errors from machines without a working Windows
        # notification service. Use the installed identity and no message content.
        subprocess.run(['powershell.exe', '-NoProfile', '-Command', '''
          Get-Service Wpn* | Format-Table Name,Status
          $manager = [Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType = WindowsRuntime]
          $manager::CreateToastNotifier('io.github.gaganaweerakoon.studyflowoffline').Setting
        '''],timeout=20)
        raise RuntimeError('Native Windows delivery failed')
    backup = wait_for(lambda: next((x for x in win.descendants(control_type='Button')
                                     if x.window_text().startswith('Data & Backup')), None))
    backup.invoke()
    # The section and heading have the same accessible name as the button.
    import_button = wait_for(lambda: next((x for x in win.descendants(control_type='Button')
                                            if x.window_text().strip() == 'Import SQLite Database'), None))
    import_button.invoke()
    # The import button already opens the native picker.
    # WebView2 exposes the file picker under the app in the UIA tree.
    # Wait for its filename control, leaving keyboard focus in the picker.
    wait_for(lambda: any(x.window_text().startswith('File name') for x in win.descendants())
             or any(w.window_text() == 'Open' for w in desktop.windows()))
    time.sleep(0.5)
    send_keys('^a')
    send_keys(str(path), with_spaces=True, pause=0.05)
    send_keys('{ENTER}')
    time.sleep(2.5)

    # Confirm branded replacement modal (no native alert/confirm)
    confirm_box = wait_for(
        lambda: next(
            (
                x
                for x in win.descendants()
                if x.element_info.control_type == 'CheckBox' and 'understand this replaces' in x.window_text().lower()
            ),
            None,
        )
    )
    try:
        confirm_box.toggle()
    except Exception:
        confirm_box.click_input()
    time.sleep(0.5)
    click('Replace Workspace')
    wait_for(lambda: find('Reload StudyFlow'), timeout=20)
    click('Reload StudyFlow')
    time.sleep(4)

    click('Study Planner')
    click('Agenda')
    wait_for(
        lambda: any(
            'Sleep' in x.window_text() and '6h' in x.window_text()
            for x in win.descendants()
        )
    )
    labels = ' '.join(x.window_text() for x in win.descendants())
    assert '11:00 PM' in labels and '5:00 AM (+1)' in labels and '1 block' in ' '.join(labels.split())
    print('Branded SQLite import and overnight Agenda passed')

    # Exercise the real, installed WebView2 pair on the disposable runner.
    click('Focus Timer')
    click('Start Focus')

    def overlays():
        return [w for w in desktop.windows() if w.process_id() == app.pid
                and w.window_text() == 'StudyFlow Focus Timer' and w.is_visible()]

    overlay = wait_for(lambda: next(iter(overlays()), None))

    def control(window, label):
        return wait_for(lambda: next((x for x in window.descendants(control_type='Button')
                                      if x.window_text().strip() == label and x.is_enabled()), None))

    def timer_value():
        # WebView2 may expose only the named timer, since the toggle button
        # has an accessible action label instead of a separate digits node.
        for item in overlay.descendants():
            match = re.fullmatch(r'(?:(?:time remaining|overtime|elapsed time),\s*)?'
                                 r'(\+?(?:\d{2}:)?\d{2}:\d{2})', item.window_text().strip(), re.I)
            if match:
                return match.group(1)

    control(overlay, 'Pause')
    time.sleep(2)
    control(win, 'Pause').invoke()
    control(overlay, 'Resume')
    frozen = wait_for(timer_value)
    win.minimize()
    time.sleep(31)
    assert len(overlays()) == 1 and overlays()[0].handle == overlay.handle
    assert timer_value() == frozen, 'Paused timer advanced'
    control(overlay, 'Resume').invoke()
    control(overlay, 'Pause')
    wait_for(lambda: timer_value() and timer_value() != frozen)
    print('Native 31-second pause and resume while minimized passed', flush=True)
    # aria-expanded exposes ExpandCollapse instead of Invoke in WebView2.
    # Exercise actual mouse hit targets and verify native window resizing.
    def size():
        rect = overlay.rectangle()
        return rect.width(), rect.height()

    compact = size()
    for _ in range(2):
        control(overlay, 'Expand timer details').click_input()
        wait_for(lambda: size()[0] > compact[0] and size()[1] > compact[1])
        control(overlay, 'Collapse timer details').click_input()
        wait_for(lambda: size() == compact)
        control(overlay, 'Expand timer details')
    print('Repeated native expand and collapse passed', flush=True)
    win.restore()
    control(overlay, 'Hide floating timer without stopping').invoke()
    wait_for(lambda: not overlays())
    control(win, 'Pause')
    control(win, 'Show floating timer').invoke()
    wait_for(lambda: len(overlays()) == 1 and overlays()[0].handle == overlay.handle)
    print('Native pause, minimize, resume, resize, hide and single-window reuse passed')
except Exception:
    print('Open windows', [(w.window_text()[:80], w.process_id()) for w in desktop.windows()][:15])
    if 'overlay' in globals():
        print('Timer', [x.window_text()[:80] for x in overlay.descendants()][:35])
    if 'win' in globals():
        print([x.window_text()[:100] for x in win.descendants() if x.window_text()][:80])
    raise
finally:
    app.terminate()
