"""Use throwaway Tauri keys and isolated synthetic workspaces. No shipped code runs."""
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
import time

root = Path(__file__).resolve().parents[2]
sys.path.insert(0,str(root/'offline'))
from delta import artifact, patch, FORMAT, PRODUCT, ROOT

cli = ['node',str(root/'node_modules/@tauri-apps/cli/tauri.js'),'signer']
suffix = '.exe' if os.name=='nt' else ''
harness = root / 'src-tauri/target/release/examples' / ('rehearse'+suffix)


def run(folder, old, new, base, target, data=None, mode=None):
    env = {k:v for k,v in os.environ.items() if not k.startswith('TAURI_SIGNING_')}
    env['BASE_VERSION'] = old
    subprocess.run([*cli,'generate','-p','','--ci','-w','test.key'],cwd=folder,env=env,stdout=subprocess.DEVNULL,check=True)
    plan = dict(product=PRODUCT,format=FORMAT,version=new,installer=artifact(target),
                url=f'{ROOT}/v{new}/StudyFlow-Offline_{new}_x64-setup.exe',
                signature='unused-by-offline-rehearsal',target=artifact(target),patches=[])
    if data is None:
        if not patch(folder,plan,old,base,target):
            raise ValueError('Unexpected inefficient fixture')
        data = next(folder.glob('*.bsdiff')).read_bytes()
    else:
        plan['patches'].append({'from':old,'base':artifact(base),'patch':artifact(data),
          'url':f'{ROOT}/v{new}/StudyFlow-{old}-to-{new}-x64.bsdiff'})
    for name,payload in [('base',base),('target',target),('patch',data)]:
        (folder/(name+'.bin')).write_bytes(payload)
    raw=json.dumps(plan,separators=(',',':'))
    (folder/'manifest').write_bytes(raw.encode())
    subprocess.run([*cli,'sign','--app-version',new,'manifest'],cwd=folder,check=True,stdout=subprocess.DEVNULL,
        env={**env,'TAURI_SIGNING_PRIVATE_KEY_PATH':str(folder/'test.key'),'TAURI_SIGNING_PRIVATE_KEY_PASSWORD':''})
    (folder/'signed.json').write_text(json.dumps(dict(manifest=raw,signature=(folder/'manifest.sig').read_text().strip())))
    if not mode:
        subprocess.run([harness],env=env,cwd=folder,check=True)
        print('Verified',old,'to',new,len(data),'bytes')
        return
    exe=folder/'studyflow.exe'
    shutil.copy2(harness,exe)
    if mode=='fail':
        env['FAIL_BOOT']='1'
    (folder/'workspace.sqlite').write_bytes(b'preserve this synthetic workspace')
    subprocess.run([exe,'install'],env=env,cwd=folder,check=True)
    flag = folder / ('rolled-back' if mode=='fail' else 'healthy')
    for _ in range(500):
        if flag.exists():
            break
        time.sleep(.1)
    assert flag.exists(),mode
    time.sleep(.5)
    assert exe.read_bytes()==(base if mode=='fail' else target)
    assert (folder/'workspace.sqlite').read_bytes()==b'preserve this synthetic workspace'
    print('Verified installation',mode)


if __name__=='__main__':
    subprocess.run(['cargo','build','--locked','--release','--manifest-path','src-tauri/Cargo.toml',
                    '-p','studyflow-delta','--example','rehearse'],cwd=root,check=True)
    for mode in ['successful','fail']:
        with tempfile.TemporaryDirectory() as tmp:
            app=harness.read_bytes()
            run(Path(tmp),'2.5.0','2.5.1',app,app+b'\nsynthetic UI change\n',mode=mode)
    if len(sys.argv)>1:
        bench=Path(sys.argv[1])
        for file in sorted(bench.glob('*.exe.bsdiff')):
            old,new=file.name.removesuffix('.exe.bsdiff').split('-')
            with tempfile.TemporaryDirectory() as tmp:
                run(Path(tmp),old,new,(bench/(old+'.exe')).read_bytes(),
                    (bench/(new+'.exe')).read_bytes(),file.read_bytes())
