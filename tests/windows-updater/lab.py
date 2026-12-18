"""Isolated test bench. No production integration, installer execution or remote requests."""
import hashlib
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

HERE = Path(__file__).resolve().parent
CONFIG = HERE.parents[1] / 'src-tauri/tauri.offline.conf.json'
PINS = json.loads((HERE / 'releases.json').read_text())
MAX = 16 << 20
WINDOW = 8 << 20
CONTEXT = ('studyflow-offline', 'windows-x86_64', 'stable', 'nsis')
ROOT = 'https://github.com/gaganaweerakoon/StudyFlow/releases/download/'
PROFILE = 'vcdiff-0/default/no-secondary/no-appheader/v1'


class Reject(ValueError):
    pass


def require(condition, code):
    if not condition:
        raise Reject(code)


def digest(data):
    return hashlib.sha256(data).hexdigest()


def canonical(obj):
    return json.dumps(obj, sort_keys=True, separators=(',', ':')).encode()


def version(v):
    parts = tuple(map(int, v.split('.')))
    require(len(parts) == 3 and min(parts) >= 0 and '.'.join(map(str, parts)) == v, 'version')
    return parts


def load_release(root, v, probe):
    # Immutable pins independently obtained from the repository release API.
    files = {}
    for name, (length, sha) in PINS[v].items():
        path = root / v / name
        require(path.stat().st_size == length <= MAX, 'length')
        files[name] = path.read_bytes()
        require(digest(files[name]) == sha, 'release_pin')
    raw = files['latest.json']
    meta = json.loads(raw)
    name = f'StudyFlow-Offline_{v}_x64-setup.exe'
    entry = meta['platforms']['windows-x86_64']
    require(meta['version'] == v and entry['url'] == ROOT + f'v{v}/' + name
            and entry['size'] == len(files[name])
            and entry['signature'] == files[name + '.sig'].decode().strip(), 'identity')

    def verify(path):
        subprocess.run([probe, CONFIG, root / v / 'latest.json', path], timeout=15,
                       check=True, stdout=subprocess.DEVNULL)
    verify(root / v / name)
    return Artifact(v, files[name], raw, verify)


class Artifact:
    def __init__(self, v, data, manifest, verify, context=CONTEXT):
        require(0 < len(data) <= MAX and len(manifest) <= 65536, 'size')
        self.data, self.manifest, self.verify, self.context = data, manifest, verify, context
        self.identity = dict(version=v, size=len(data), sha256=digest(data),
                             manifest=digest(manifest), context=list(context))

    def check(self, path):
        # Independent oracle only available to the experiment.
        require(path.stat().st_size == self.identity['size'], 'output_size')
        data = path.read_bytes()
        require(digest(data) == self.identity['sha256'] and data == self.data, 'target_digest')
        self.verify(path)


def synthetic(v, data, key, edition='lab-offline'):
    context = (edition, 'windows-x86_64', 'lab', 'fixture')
    header = canonical([context, v, digest(data)])
    sig = key.sign(header)
    public = key.public_key()

    def verify(path):
        public.verify(sig, canonical([context, v, digest(path.read_bytes())]))
    return Artifact(v, data, header + sig, verify, context)


def check_profile(patch, base_size, expected):
    """Validate framing before xdelta. Reject secondary coding and target dictionaries."""
    require(0 < expected <= MAX and 5 < len(patch) <= MAX, 'limits')
    require(patch[:5] == bytes.fromhex('d6c3c40000'), 'header')
    pos, total = 5, 0

    def byte():
        nonlocal pos
        require(pos < len(patch), 'truncated')
        pos += 1
        return patch[pos - 1]

    def integer():
        n = 0
        for _ in range(4):
            x = byte()
            n = (n << 7) | (x & 127)
            if x < 128:
                return n
        raise Reject('integer')

    windows = 0
    while pos < len(patch):
        windows += 1
        flag = byte()
        require(windows <= 4 and flag in (0, 1), 'window')
        if flag:
            require(integer() + integer() <= base_size, 'source')
        length = integer()
        end = pos + length
        size = integer()
        total += size
        require(0 < size <= WINDOW and total <= expected and byte() == 0, 'expansion')
        sections = integer() + integer() + integer()
        require(pos + sections == end <= len(patch), 'sections')
        pos = end
    require(total == expected, 'output_size')


def encode(base, target):
    with tempfile.TemporaryDirectory() as tmp:
        src, dest, diff = [Path(tmp) / n for n in ('source', 'target', 'patch')]
        src.write_bytes(base.data)
        dest.write_bytes(target.data)
        subprocess.run(['xdelta3', '-e', '-9', '-D', '-R', '-n', '-A', '-S', 'none',
                        '-W', str(WINDOW), '-B', str(MAX), '-s', src, dest, diff],
                       check=True, timeout=60, env={'PATH': os.environ['PATH']})
        return diff.read_bytes()


class Pair:
    def __init__(self, base, target, patch, signer=None):
        require(base.context == target.context, 'edition')
        require(version(base.identity['version']) < version(target.identity['version']), 'downgrade')
        self.base, self.target, self.patch = base, target, patch
        key = signer or Ed25519PrivateKey.generate()
        self.public = key.public_key()
        self.meta = canonical(dict(schema=1, sequence=2, expires=200, issued=100,
                                   base=base.identity, target=target.identity, format=PROFILE,
                                   patchSize=len(patch), patchSha256=digest(patch)))
        self.sig = key.sign(self.meta)

    def authorize(self, now=110, floor=1, envelope=None):
        # Lab clock and pinned channel checkpoint, never trust a key from the envelope.
        raw = self.meta + self.sig if envelope is None else envelope
        require(64 < len(raw) <= 65536 + 64, 'metadata_size')
        self.public.verify(raw[-64:], raw[:-64])
        require(raw[:-64] == self.meta, 'plan_changed')
        m = json.loads(raw[:-64])
        require(m['schema'] == 1 and m['format'] == PROFILE, 'unsupported')
        require(m['sequence'] > floor and m['issued'] <= now < m['expires'], 'stale')
        require(m['base'] == self.base.identity and m['target'] == self.target.identity, 'binding')
        require(0 < m['patchSize'] <= MAX, 'patch_size')
        return m

    def reconstruct(self, cached, patch, stage, free=None):
        m = self.authorize()
        size = m['target']['size']
        require(len(patch) == m['patchSize'] and digest(patch) == m['patchSha256'], 'patch_digest')
        require(cached.is_file() and cached.stat().st_size == m['base']['size']
                and digest(cached.read_bytes()) == m['base']['sha256'], 'cache')
        self.base.verify(cached)
        check_profile(patch, cached.stat().st_size, size)
        free = shutil.disk_usage(stage).free if free is None else free
        require(free >= len(patch) + size + (8 << 20), 'low_disk')
        diff, dest = stage / 'patch', stage / 'reconstructed'
        with diff.open('xb') as f:
            f.write(patch)
        cmd = [sys.executable, HERE / 'decode.py', cached, diff, dest, str(size)]
        result = json.loads(subprocess.check_output(cmd, timeout=15))
        self.target.check(dest)
        result['stage_bytes'] = diff.stat().st_size + dest.stat().st_size
        return result


def eligible(candidate, full):
    return candidate * 100 <= full * 70
