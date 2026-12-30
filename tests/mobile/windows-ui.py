"""Operate the installed desktop through Windows UI Automation in disposable CI."""
import os, sys, time, json, re, base64
from pathlib import Path
from pywinauto import Desktop, mouse
from PIL import ImageGrab
import zxingcpp

assert os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted'
out=Path('out/paired')
# A shared session opens a separate "StudyFlow Focus Timer" overlay in this process.
window=Desktop(backend='uia').window(process=int(os.environ['DESKTOP_PID']),title_re=r'^StudyFlow(?: Offline)?$').wrapper_object()
window.set_focus()
def snap(name):
    ImageGrab.grab().save(out/(name+'.png'))
def locate(label,optional=False):
    for _ in range(8):
        controls=window.descendants()
        for e in controls:
            text=e.window_text().strip()
            if text==label or text.startswith(label+' ') or text.startswith(label+'\n') or (label.isdigit() and label in text):
                return e
        time.sleep(.7)
    if optional: return None
    if sys.argv[1]=='setup':
        snap('desktop-setup-error')
        print('Desktop setup controls found:',len(controls),file=sys.stderr)
    raise RuntimeError('Missing desktop control' if label.isdigit() else 'Missing '+label)
def click(label):
    item=locate(label)
    try: item.invoke()
    except Exception: item.click_input()
    time.sleep(1)
def qr():
    def valid(data):
        if not isinstance(data, dict): return False
        hosts, port = data.get('hosts'), data.get('port')
        if not (data.get('v') == 1 and isinstance(hosts, list) and hosts
                and all(isinstance(h, str) and h for h in hosts)
                and type(port) is int and 1 <= port <= 65535
                and isinstance(data.get('pc'), str) and data['pc']
                and isinstance(data.get('code'), str) and re.fullmatch(r'[0-9a-f]{64}', data['code'])
                and isinstance(data.get('pin'), str)): return False
        return len(base64.b64decode(data['pin'], validate=True)) == 32
    image = locate('StudyFlow phone pairing QR code', True)
    if image:
        try: image.iface_scroll_item.ScrollIntoView()
        except Exception: pass
    for step in range(12):
        frames = []
        if image:
            r = image.rectangle()
            if r.width() > 0 and r.height() > 0:
                frames.append(ImageGrab.grab(bbox=(r.left-8,r.top-8,r.right+8,r.bottom+8),all_screens=True))
        frame = ImageGrab.grab()
        frames.append(frame)
        for picture in frames:
            for code in zxingcpp.read_barcodes(picture, formats=zxingcpp.BarcodeFormat.QRCode):
                try:
                    data = json.loads(code.bytes.decode('utf-8'))
                    if valid(data): return data
                except (ValueError, TypeError): pass
        mouse.scroll(coords=(frame.width*2//3,frame.height//2),wheel_dist=-2)
        time.sleep(.75)
    raise RuntimeError('No valid StudyFlow invitation on the Windows pairing screen')
action=sys.argv[1]
if action=='setup':
    if locate('Finish later',True):click('Finish later')
    snap('windows-home')
    click('Settings')
    click('Mobile Companion')
    locate('Pair phone')
    snap('windows-pairing')
elif action=='invite':
    click('Pair phone')
    print(json.dumps(qr()))
elif action=='confirm':
    digits=sys.stdin.read().strip()
    if not re.fullmatch(r'[0-9]{6}',digits): raise RuntimeError('Invalid verification digits')
    locate(digits)
    click('Confirm matching phone')
    locate('Unpair')
elif action=='pair-settings':
    click('Settings')
    click('Mobile Companion')
    locate('Pair phone')
elif action in ('before-import','verify-import'):
    if action=='verify-import' and locate('Review sync', True):
        raise RuntimeError('Windows unexpectedly presented a first-pair review')
    if os.environ.get('OFFLINE_INSTALLER'):
        from paired_store import first_import_snapshot, check_first_import
        directory=Path(os.environ['LOCALAPPDATA'])/'io.github.gaganaweerakoon.studyflowoffline'
        if action=='before-import':
            import sqlite3
            last_error=None
            for attempt in range(30):
                try:
                    snapshot=first_import_snapshot(directory)
                except (ValueError,sqlite3.OperationalError) as error:
                    last_error=error
                    if attempt<29:
                        time.sleep(.2)
                else:
                    print(json.dumps(snapshot))
                    break
            else:
                raise RuntimeError('Windows seed did not become durably readable before pairing') from last_error
        else:
            check_first_import(directory,json.load(sys.stdin))
    if action=='verify-import':
        snap('windows-sync')
        click('Tasks')
        locate('Windows test task')
        if locate('Unpaired Android record', True):
            raise RuntimeError('First import uploaded the unpaired Android task')
elif action=='verify':
    locate('Native LAN record')
    snap('windows-phone-task')
elif action=='timing-task':
    from pywinauto.keyboard import send_keys
    title=sys.stdin.readline().strip()
    assert re.fullmatch(r'ProbeA[0-9]{2}', title)
    click('New task')
    # Restoring focus to a new task modal may lag on a busy emulator host.
    # Verify the synthetic title before submitting exactly once.
    def title_field():
        return next((c for c in window.descendants(control_type='Edit')
                     if c.window_text().strip() == 'Task title'
                     or c.element_info.automation_id == 'work-taskTitle'), None)
    for _ in range(35):
        field = title_field()
        if field and field.is_enabled() and field.is_visible():
            break
        time.sleep(.2)
    else:
        raise RuntimeError('Task title field did not become editable')
    for _ in range(3):
        field.click_input()
        if not field.has_keyboard_focus():
            time.sleep(.3)
            continue
        send_keys('^a')
        send_keys(title, pause=.09, with_spaces=True)
        time.sleep(.2)
        if field.has_keyboard_focus() and field.get_value() == title:
            break
    else:
        raise RuntimeError('Synthetic task input mismatch before submission')
    send_keys('{ENTER}')
    for _ in range(40):
        if title_field() is None:
            break
        time.sleep(.2)
    else:
        raise RuntimeError('Task modal still open after submission')
elif action=='desktop-task':
    from pywinauto.keyboard import send_keys
    title=sys.stdin.readline().strip()
    assert title in ('Windows test task','Windows live task')
    if not locate('New task',True):
        click('Tasks')
    click('New task')
    send_keys(title,with_spaces=True)
    send_keys('{ENTER}')
    locate(title)
    snap('windows-seed-task' if title=='Windows test task' else 'windows-both-tasks')
elif action=='return-tasks':
    click('Tasks')
    locate('Native LAN record')
elif action=='delete':
    click('Native LAN record')
    click('Delete task')
    click('Confirm deletion')
    snap('windows-deletion')
elif action in ('offline-original','offline-tombstone'):
    import sqlite3
    db=Path(os.environ['LOCALAPPDATA'])/'io.github.gaganaweerakoon.studyflowoffline'/'studyflow.sqlite'
    expected=sys.stdin.readline().strip() if action=='offline-tombstone' else ''
    for _ in range(25):
        with sqlite3.connect(db.as_uri()+'?mode=ro',uri=True) as con:
            tasks=json.loads(con.execute("SELECT data FROM documents WHERE name='workspace'").fetchone()[0])['tasks']
            titles=[item['title'] for item in tasks]
            assert 'Offline rename' not in titles and 'Independent offline change' not in titles
            if action=='offline-original':
                rows=[item for item in tasks if item['title']=='Native LAN record']
                assert len(rows)==1
                print(rows[0]['id'])
                break
            found=con.execute("SELECT deleted FROM lan_changes WHERE key=?",('tasks/'+expected,)).fetchone()
            if expected and found==(1,) and all(item['id']!=expected for item in tasks):
                break
        time.sleep(.2)
    else:
        raise RuntimeError('Missing durable Windows task deletion before reconnect')
elif action=='safe-row':
    import sqlite3
    db=Path(os.environ['LOCALAPPDATA'])/'io.github.gaganaweerakoon.studyflowoffline'/'studyflow.sqlite'
    with sqlite3.connect(db.as_uri()+'?mode=ro',uri=True) as con:
        data=json.loads(con.execute("SELECT data FROM documents WHERE name='workspace'").fetchone()[0])
    titles=[item['title'] for item in data['tasks']]
    assert titles.count('Independent offline change')==1
    assert 'Offline rename' not in titles and 'Native LAN record' not in titles
elif action=='file':
    import sqlite3,base64
    db=Path(os.environ['LOCALAPPDATA'])/'io.github.gaganaweerakoon.studyflowoffline'/'studyflow.sqlite'
    with sqlite3.connect(db.as_uri()+'?mode=ro',uri=True) as con:
        data=json.loads(con.execute("SELECT data FROM documents WHERE name='workspace'").fetchone()[0])
    note=next(x for x in data['notes'] if x['title']=='Transfer check')
    assert base64.b64decode(note['phoneAssets'][0]['file'].split(',')[1])==b'a'*280000
elif action=='focus-anchor':
    from paired_store import workspace
    db=Path(os.environ['LOCALAPPDATA'])/'io.github.gaganaweerakoon.studyflowoffline'/'studyflow.sqlite'
    run=sys.stdin.readline().strip()
    for _ in range(40):
        _, data=workspace(db)
        timer=data.get('focusClock',{}).get('timer',{})
        if timer.get('runId')==run and timer.get('running'):
            print(timer['phaseStartedAtMs'] - timer['phaseBaseElapsedSeconds']*1000)
            break
        time.sleep(.2)
    else:
        raise RuntimeError('Shared timer missing from Windows storage')
elif action=='pause-focus':
    click('Focus Timer')
    click('Pause')
    locate('Resume')
    snap('windows-shared-pause')
elif action=='pause-break':
    click('Pause break')
    locate('Resume break')
elif action=='end-break':
    locate('Pause break')
    click('Return to session')
    locate('Resume')
elif action=='finish-focus':
    locate('Pause')
    click('Complete')
    locate('Start focus')
    snap('windows-shared-complete')
