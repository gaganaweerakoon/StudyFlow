"""Reproducible, offline comparison on separately pinned official installer bytes."""
from pathlib import Path
from time import monotonic
import argparse
import hashlib
import json
import subprocess

import bsdiff4

pairs = [('2.4.0','2.4.1'), ('2.3.0','2.4.0'), ('2.2.7','2.3.0'), ('2.2.6','2.2.7'), ('2.2.6','2.4.1')]
pins = json.loads(Path(__file__).with_name('releases.json').read_text())
if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('directory', type=Path, help='Directory containing VERSION.nsis files')
    parser.add_argument('--seven', default='7z')
    opt = parser.parse_args()
    for version in sorted({v for pair in pairs for v in pair}):
        installer = opt.directory / (version + '.nsis')
        expected = pins[version][f'StudyFlow-Offline_{version}_x64-setup.exe']
        if [installer.stat().st_size, hashlib.sha256(installer.read_bytes()).hexdigest()] != expected:
            raise ValueError('Unrecognized installer ' + version)
        data = subprocess.check_output([opt.seven, 'e','-so',str(installer),'studyflow.exe'])
        if not data.startswith(b'MZ'):
            raise ValueError('Missing executable')
        installer.with_suffix('.exe').write_bytes(data)
    print('from,to,type,full_bytes,patch_bytes,build_seconds,apply_seconds')
    for old, new in pairs:
        full = (opt.directory / (new + '.nsis')).stat().st_size
        for ext in ['exe','nsis']:
            src, dst = ((opt.directory / (v + '.' + ext)).read_bytes() for v in [old,new])
            t = monotonic()
            delta = bsdiff4.diff(src, dst)
            t2 = monotonic()
            if bsdiff4.patch(src, delta) != dst:
                raise ValueError('Byte mismatch')
            print(old,new,ext,full,len(delta),round(t2-t,2),round(monotonic()-t2,2),sep=',',flush=True)
            (opt.directory / f'{old}-{new}.{ext}.bsdiff').write_bytes(delta)
