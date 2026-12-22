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
        print('Visible UI:',[c.window_text()[:35] for c in controls if c.window_text()][:80],file=sys.stderr)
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
    click('Data & Backup')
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
