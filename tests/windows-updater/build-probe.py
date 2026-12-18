"""Use the app lock as input in a disposable workspace, never modify the shared lock."""
import os
import shutil
import subprocess
import tempfile
import tomllib
from pathlib import Path

here = Path(__file__).resolve().parent
lock = here.parents[1] / 'src-tauri/Cargo.lock'


def pins(path):
    return {(p['name'], p['version'], p['checksum'])
            for p in tomllib.loads(path.read_text())['package'] if 'checksum' in p}


with tempfile.TemporaryDirectory() as tmp:
    work = Path(tmp)
    shutil.copytree(here / 'probe/src', work / 'src')
    shutil.copy(here / 'probe/Cargo.toml', work)
    shutil.copy(lock, work)
    target = Path(os.environ.get('CARGO_TARGET_DIR', here / 'probe/target')).resolve()
    subprocess.run(['cargo', 'metadata', '--format-version', '1',
                    '--filter-platform', 'x86_64-unknown-linux-gnu'],
                   cwd=work, stdout=subprocess.DEVNULL, check=True)
    extra = pins(work / 'Cargo.lock') - pins(lock)
    if extra:
        raise RuntimeError(f'Unexpected dependencies: {extra}')
    subprocess.run(['cargo', 'build', '--locked', '--target-dir', target], cwd=work, check=True)
    print(target / 'debug' / 'studyflow-updater-probe')
