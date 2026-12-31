"""Exercise the release pipeline using pinned installer bytes and isolated test keys.

Run after measure.py. No keys from the environment, publication, or launched installers.
"""
import argparse
from contextlib import chdir
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile
from unittest.mock import patch

root = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(root / 'offline'))
import delta

cli = ['node', root/'node_modules/@tauri-apps/cli/tauri.js', 'signer']
pins = json.loads(Path(__file__).with_name('releases.json').read_text())


def exercise(bench, tmp):
    env = {k:v for k,v in os.environ.items() if not k.startswith('TAURI_SIGNING_')}
    subprocess.run([*cli,'generate','-p','','--ci','-w','test.key'],env=env,
                   stdout=subprocess.DEVNULL,check=True)
    signing = {**env, 'TAURI_SIGNING_PRIVATE_KEY': Path('test.key').read_text().strip(),
               'TAURI_SIGNING_PRIVATE_KEY_PASSWORD':''}

    def sign(version, file):
        subprocess.run([*cli,'sign','--app-version',version,file],env=signing,
                       check=True,stdout=subprocess.DEVNULL)
        return Path(str(file)+'.sig').read_text().strip()

    def fetch(url, limit):
        if url.startswith('https://api.github.com/'):
            return json.dumps([dict(tag_name='v'+v,draft=False,prerelease=False) for v in releases]).encode()
        assert url.startswith(delta.ROOT+'/v')
        version, name = url[len(delta.ROOT+'/v'):].split('/')
        data = (tmp/version/name).read_bytes()
        assert len(data)<=limit
        return data

    (tmp/'offline').mkdir()
    shutil.copy(root/'offline/verify-release.mjs',tmp/'offline')
    cfg = tmp/'src-tauri'
    cfg.mkdir()
    for file in ('tauri.conf.json','restore-offline.nsh'):
        shutil.copy(root/'src-tauri'/file,cfg)
    config = json.loads((root/'src-tauri/tauri.offline.conf.json').read_text())
    config['plugins']['updater']['pubkey'] = Path('test.key.pub').read_text().strip()
    releases = []
    for version in ('2.4.0','2.4.1'):
        out = tmp/version
        out.mkdir()
        config['version'] = version
        (cfg/'tauri.offline.conf.json').write_text(json.dumps(config))
        name = f'StudyFlow-Offline_{version}_x64-setup.exe'
        installer = out/name
        shutil.copy(bench/(version+'.nsis'),installer)
        data = delta.artifact(installer.read_bytes())
        assert [data['size'],data['sha256']] == pins[version][name]
        target = bench/(version+'.exe')
        item = dict(url=f'{delta.ROOT}/v{version}/{name}',size=data['size'],signature=sign(version,installer))
        feed = dict(version=version,notes='Rehearsal',pub_date='2026-01-01T00:00:00Z',
                    platforms={'windows-x86_64':item})
        (out/'latest.json').write_bytes(json.dumps(feed).encode())
        manifest = tmp/(version+'.json')
        with patch.object(delta,'fetch',fetch):
            delta.build(out,target,manifest)
        sign(version,manifest)
        delta.package(out,manifest)
        subprocess.run(['node','offline/verify-release.mjs',out],check=True,
                       env={**env,'TEST_APP':str(target)})
        assert len(json.loads(manifest.read_bytes())['patches']) == len(releases)
        if releases:
            assert next(out.glob('*.bsdiff')).read_bytes() == (bench/'2.4.0-2.4.1.exe.bsdiff').read_bytes()
        releases.append(version)


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('bench',type=Path)
    bench = parser.parse_args().bench.resolve()
    with tempfile.TemporaryDirectory() as folder, chdir(folder):
        exercise(bench, Path(folder))
    print('Verified full enrollment, signed direct patch and legacy installer metadata.')
