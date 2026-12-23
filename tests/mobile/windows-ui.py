"""Operate the installed desktop through Windows UI Automation in disposable CI."""
import os, sys, time, json
from pathlib import Path
from pywinauto import Desktop, mouse
from PIL import ImageGrab
import zxingcpp

assert os.environ.get('RUNNER_ENVIRONMENT')=='github-hosted'
out=Path('out/paired')
window=Desktop(backend='uia').window(process=int(os.environ['DESKTOP_PID']),title_re='.*StudyFlow.*').wrapper_object()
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
    for step in range(6):
        img=ImageGrab.grab()
        codes=zxingcpp.read_barcodes(img)
        if codes:
            return codes[0].text
        mouse.scroll(coords=(img.width*2//3,img.height//2),wheel_dist=-2)
        time.sleep(.75)
    raise RuntimeError('QR not visible')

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
    print(json.dumps(json.loads(qr())))
elif action=='confirm':
    locate(sys.stdin.readline().strip())
    click('Confirm matching phone')
    locate('Unpair')
elif action=='verify':
    snap('windows-sync')
    click('Tasks')
    locate('Native LAN record')
    snap('windows-phone-task')
    if os.environ.get('OFFLINE_INSTALLER'):
        from paired_store import check_first_merge
        check_first_merge(Path(os.environ['LOCALAPPDATA'])/'io.github.gaganaweerakoon.studyflowoffline')
elif action=='desktop-task':
    from pywinauto.keyboard import send_keys
    click('New task')
    send_keys('Windows test task',with_spaces=True)
    send_keys('{ENTER}')
    locate('Windows test task')
    snap('windows-both-tasks')
elif action=='delete':
    click('Native LAN record')
    click('Delete task')
    click('Confirm deletion')
    snap('windows-deletion')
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
elif action=='handoff':
    click('Settings')
    if not locate('Continue from Android',True):
        click('Mobile Companion')
    locate('Continue from Android')
    snap('windows-handoff')
    click('Continue from Android')
    click('Focus Timer')
    locate('Start focus')
    snap('windows-remainder')
