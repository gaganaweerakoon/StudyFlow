import json, re, time, os, sys, subprocess, pathlib, hashlib, xml.etree.ElementTree as ET
P='io.github.gaganaweerakoon.studyflow.direct'
E=pathlib.Path('evidence')
def adb(*args, timeout=160,check=True):
    p=subprocess.run(['adb','-s','emulator-5554',*map(str,args)],timeout=timeout,stdout=subprocess.PIPE,stderr=subprocess.PIPE,check=check)
    if p.stderr: print(p.stderr.decode()[-200:])
    return p.stdout
def sh(*args):
    return adb('shell',*args).decode().strip()
def device():
    assert sh('getprop ro.boot.qemu')=='1' or sh('getprop ro.kernel.qemu')=='1'
    assert sh('getprop ro.build.version.sdk')=='35'
def capture(tag):
    data=adb('exec-out','screencap','-p')
    assert data.startswith(b'\x89PNG')
    (E/(tag+'.png')).write_bytes(data)
def dump():
    raw=adb('exec-out','uiautomator','dump','/dev/tty',check=False)
    if b'</hierarchy>' not in raw:
        print('UI unavailable',raw[-150:]);return []
    (E/'last.xml').write_bytes(raw)
    tree=ET.fromstring(raw[raw.index(b'<hierarchy'):raw.rfind(b'</hierarchy>')+12])
    out=[]
    for n in tree.iter('node'):
        a=n.attrib
        l,t,r,b=map(int,re.findall(r'\d+',a['bounds']))
        if l>=r or t>=b:continue
        if a['class']=='android.widget.Spinner' and a['package']==P and (t+b)//2 < 480:
            out.append(('Section chooser',(l+r)//2,(t+b)//2,P))
        for txt in set([a['text'],a['content-desc']]):
            if txt:out.append((txt,(l+r)//2,(t+b)//2,a['package']))
    return out
def click(pattern,scroll=False,doc=False,attempts=4):
    for i in range(attempts):
        items=dump()
        if any(p=='android' and 'Launcher' in txt and 'responding' in txt for txt,x,y,p in items):
            for txt,x,y,p in items:
                if p=='android' and txt=='Wait':
                    sh('input','tap',x,y)
                    time.sleep(4)
            continue
        for txt,x,y,p in items:
            if p in (['com.android.documentsui','com.google.android.documentsui'] if doc else [P]) and re.fullmatch(pattern,txt.strip(),re.I):
                if scroll and not 116<y<810:
                    start_y,end_y=(703,405) if y>=810 else (350,580)
                    sh('input','swipe',268,start_y,268,end_y,500)
                    break
                print('Tap',txt[:48],x,y,flush=True)
                sh('input','tap',x,y)
                time.sleep(1)
                return
        if items and scroll and i>0 and not any(re.fullmatch(pattern,v[0].strip(),re.I) for v in items) and any(v[3]==P for v in items):
            sh('input','swipe',268,725,268,360,450)
        time.sleep(1)
    print([(x[0][:42],x[1],x[2]) for x in items][-32:])
    capture('stopped')
    raise RuntimeError('Missing '+pattern)
def onboard():
    click('Continue without pairing',attempts=10)
    click('Skip for now',scroll=True)
def settings():
    click('More')
    click('Settings')
    if version=='6':
        time.sleep(2)
        items=dump()
        print('Legacy settings',[(n[:32],x,y) for n,x,y,_ in items][:16])
        capture('chooser')
        options=[(x,y) for n,x,y,p in items if p==P and n=='Section chooser']
        if options:
            sh('input','tap',*min(options,key=lambda a:a[1]))
        else:
            label=next((y for n,x,y,p in items if n=='Settings section' and p==P),None)
            if not label: raise RuntimeError('No settings section control')
            sh('input','tap',230,label+44)
        time.sleep(1)
        print('Options',dump()[:12])
    click('Data & Backup',scroll=True,attempts=7)
def loadfile(name):
    click('Restore phone backup',scroll=True,attempts=9)
    click(re.escape(name),doc=True,attempts=6)
    click('Replace local data',scroll=True)
    if version=='6':
        prompt=dump()
        assert any(txt.startswith('Replace all current phone data') and pkg==P for txt,x,y,pkg in prompt)
        click('OK')
    else:
        click('Replace')
    time.sleep(5)
def export(tag):
    click('Export backup',scroll=True,attempts=9)
    click('Save',doc=True,attempts=6)
    path='/sdcard/Download/StudyFlow.json'
    for attempt in range(10):
        time.sleep(2)
        buf=adb('exec-out','cat',path,check=False)
        try:data=json.loads(buf)
        except ValueError:continue
        if data.get('version')!=1 or not data.get('tasks'):raise ValueError('No tasks')
        (E/(tag+'.json')).write_bytes(buf)
        print('Exported',tag,len(buf),hashlib.sha256(buf).hexdigest())
        sh('mv',path,'/sdcard/Download/'+tag+'.json')
        return
    raise RuntimeError('No JSON')
def verify(src,dst):
    a,b=[json.load(open(path)) for path in (src,dst)]
    assert a==b, [k for k in set(a)|set(b) if a.get(k)!=b.get(k)]
    print('Matched',len(a['tasks']),'tasks',len(a['notes']),'notes',len(a['logs']),'sessions',len(a['cards']),'cards and',len(a),'top-level keys')
def start():
    print(sh('am','start','-n',P+'/io.github.gaganaweerakoon.studyflow.MainActivity'))
def reopen():
    sh('am','force-stop',P)
    start()
    time.sleep(8)

if __name__=='__main__':
    version=sys.argv[1]
    assert version in ('6','10')
    device()
    assert not sh('pm list packages '+P)
    print(adb('install','old.apk').decode())
    info=sh('dumpsys package '+P)
    assert 'versionCode='+version+' ' in info
    print('Installed historical build',version)
    seed=pathlib.Path(__file__).with_name('synthetic.json')
    print(adb('push',seed,'/sdcard/Download/fixture.json').decode())
    sh('am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file:///sdcard/Download/fixture.json')
    start()
    onboard()
    settings()
    loadfile('fixture.json')
    reopen()
    settings()
    export('from'+version)
    verify(seed,E/('from'+version+'.json'))
    capture('exported')
