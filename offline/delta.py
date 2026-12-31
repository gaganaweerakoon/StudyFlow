"""Generate direct BSDIFF40 updates from verified, previously enrolled builds."""
import hashlib
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from urllib.request import Request, urlopen

REPO = 'gaganaweerakoon/StudyFlow'
ROOT = 'https://github.com/' + REPO + '/releases/download'
FORMAT = 'studyflow/windows-x86_64/bsdiff40/v1'
PRODUCT = 'io.github.gaganaweerakoon.studyflowoffline'
LIMIT = 96 * 1024**2


def version(s):
    if not re.fullmatch(r'(?:0|[1-9][0-9]*)(?:\.(?:0|[1-9][0-9]*)){2}', s):
        raise ValueError('Expected a stable version')
    return tuple(map(int, s.split('.')))


def artifact(data):
    return dict(size=len(data), sha256=hashlib.sha256(data).hexdigest())


def patch(out, plan, old, base, target):
    import bsdiff4
    start, end = version(old), version(plan['version'])
    if start >= end or start[0] != end[0] or len(plan['patches']) >= 5:
        return False
    if not 0 < len(base) <= LIMIT or not 0 < len(target) <= LIMIT:
        raise ValueError('Image exceeds update limits')
    data = bsdiff4.diff(base, target)
    if len(data) > 24 * 1024**2 or len(data) * 10 > plan['installer']['size'] * 7:
        print('Omitted inefficient patch from', old)
        return False
    if bsdiff4.patch(base, data) != target:
        raise ValueError('Reconstructed executable differs')
    name = f"StudyFlow-{old}-to-{plan['version']}-x64.bsdiff"
    (out / name).write_bytes(data)
    plan['patches'].append({'from':old, 'base':artifact(base), 'patch':artifact(data),
                            'url':f"{ROOT}/v{plan['version']}/{name}"})
    return True


def fetch(url, limit):
    with urlopen(Request(url, headers={'User-Agent':'StudyFlow-release'}), timeout=60) as response:
        data = response.read(limit + 1)
        if len(data) > limit or not response.url.startswith('https://'):
            raise ValueError('Unexpected release response')
        return data


def baselines(current):
    releases = json.loads(fetch(f'https://api.github.com/repos/{REPO}/releases?per_page=60', 8*1024**2))
    keys = set()
    for release in releases:
        tag = release['tag_name']
        if release['draft'] or release['prerelease'] or not re.fullmatch(r'v\d+\.\d+\.\d+', tag):
            continue
        key = version(tag[1:])
        if key[0] == current[0] and key < current:
            keys.add(key)
    for key in sorted(keys, reverse=True)[:5]:
        yield '.'.join(map(str, key))


def layout():
    # New shortcuts, hooks, sidecars or resources require an installer transition.
    inputs = []
    for config in ('tauri.conf.json','tauri.offline.conf.json'):
        cfg = json.loads((Path('src-tauri')/config).read_text(encoding='utf-8-sig'))
        bundle = cfg['bundle']
        if bundle.get('resources') or bundle.get('externalBin'):
            return None
        bundle.get('windows',{}).pop('signCommand', None)
        inputs.append([cfg['productName'],cfg['identifier'],bundle])
    inputs.append(Path('src-tauri/restore-offline.nsh').read_text())
    return hashlib.sha256(json.dumps(inputs,sort_keys=True).encode()).hexdigest()


def build(out, reference, dest):
    latest = json.loads((out/'latest.json').read_text(encoding='utf-8-sig'))
    current = latest['version']
    remote = latest['platforms']['windows-x86_64']
    target = reference.read_bytes()
    if len(target)>LIMIT or not target.startswith(b'MZ'):
        raise ValueError('Invalid target executable')
    installer = out / f'StudyFlow-Offline_{current}_x64-setup.exe'
    compatibility = layout()
    plan = dict(format=FORMAT, product=PRODUCT, version=current, layout=compatibility or '0'*64,
                installer=artifact(installer.read_bytes()),
                url=remote['url'], signature=remote['signature'], target=artifact(target), patches=[])
    for old in baselines(version(current)) if compatibility else ():
        url = f'{ROOT}/v{old}/'
        raw = fetch(url+'latest.json', 65536)
        if 'studyflow_delta' not in json.loads(raw):
            # Legacy clients need one standard upgrade to install the engine.
            continue
        with tempfile.TemporaryDirectory() as tmp:
            folder = Path(tmp)
            name = f'StudyFlow-Offline_{old}_x64-setup.exe'
            (folder/'latest.json').write_bytes(raw)
            for asset in (name, name+'.sig','SHA256SUMS.txt'):
                (folder/asset).write_bytes(fetch(url+asset, LIMIT if asset==name else 65536))
            # Authenticate with the app's pinned key before opening an archive.
            subprocess.run(['node','offline/verify-release.mjs',str(folder),old,'baseline'],check=True)
            previous = json.loads(json.loads(raw)['studyflow_delta']['manifest'])
            if previous['layout'] != compatibility:
                continue
            base = subprocess.check_output(['7z','e','-so',str(folder/name),'studyflow.exe'])
            if artifact(base) != previous['target']:
                raise ValueError('Previous app differs from the signed baseline')
            patch(out,plan,old,base,target)
    dest.write_bytes(json.dumps(plan,sort_keys=True,separators=(',',':')).encode())


def package(out, source):
    feed = out/'latest.json'
    latest = json.loads(feed.read_text(encoding='utf-8-sig'))
    latest['studyflow_delta'] = dict(manifest=source.read_text(),signature=Path(str(source)+'.sig').read_text().strip())
    feed.write_bytes(json.dumps(latest,ensure_ascii=False,indent=2).encode())
    sums = [artifact(p.read_bytes())['sha256']+'  '+p.name for p in sorted(out.iterdir()) if p.name!='SHA256SUMS.txt']
    (out/'SHA256SUMS.txt').write_bytes(('\n'.join(sums)+'\n').encode())


if __name__ == '__main__':
    out = Path('release-assets')
    dest = Path('studyflow-manifest.json')
    if sys.argv[1] == 'build':
        build(out,Path(os.environ['TEST_APP']),dest)
    elif sys.argv[1] == 'package':
        package(out,dest)
    else:
        raise ValueError('Unknown operation')
