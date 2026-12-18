"""Run with an offline mirror laid out as <root>/<version>/<release filename>."""
import base64
import csv
import lzma
import random
import resource
import sys
import tempfile
import time
from pathlib import Path

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey
from lab import Pair, digest, encode, load_release, synthetic
from transport import Wire, transfer


def pairs(root, probe):
    releases = [load_release(root, '2.0.' + str(i), probe) for i in range(3)]
    for a, b in [(0, 1), (1, 2), (0, 2)]:
        yield f'real-{a}-{b}', releases[a], releases[b]
    # Synthetic inputs are deliberately non-executable. Positions are assumptions.
    rng = random.Random(20261218)
    key = Ed25519PrivateKey.generate()
    original = base64.b64encode(rng.randbytes(7500000))

    def package(data):
        return lzma.compress(data, preset=1)
    base = synthetic('2.1.0', package(original), key)
    for index, (name, offset, change) in enumerate([
        ('text', 9000000, b'StudyFlow'),
        ('style', 8000000, b'.timer{padding:8px}' * 50),
        ('native', 2000000, rng.randbytes(4096)),
        ('dependency', 1000000, rng.randbytes(1 << 20)),
        ('art', len(original), rng.randbytes(3 << 20))
    ], 1):
        data = original[:offset] + change + original[offset + len(change):]
        yield name, base, synthetic(f'2.1.{index}', package(data), key)


def cpu():
    return sum(sum(resource.getrusage(who)[:2]) for who in
               [resource.RUSAGE_SELF, resource.RUSAGE_CHILDREN])


def trial(pair, case, run, path):
    with tempfile.TemporaryDirectory() as tmp:
        root = Path(tmp)
        stage = root / 'stage'
        stage.mkdir()
        cached = root / 'base'
        if path != 'cold':
            cached.write_bytes(pair.base.data)
        wire = Wire(path if path in ('disconnect', 'corrupt') else None)
        start = time.perf_counter()
        before = cpu()
        reason, decoder, full = transfer(pair, cached, stage, wire,
                                         mode='force' if path == 'diagnostic' else 'policy')
        elapsed, used = time.perf_counter() - start, cpu() - before
        total = sum(wire.counts.values())
        return dict(case=case, run=run, path=path, result=reason,
                    base_sha=digest(pair.base.data), target_sha=digest(pair.target.data),
                    patch_sha=digest(pair.patch), patch_size=len(pair.patch),
                    full_wire=full, **{k: wire.counts.get(k, 0) for k in
                                       ('latest', 'policy', 'patch', 'full')},
                    total=total, saving_pct=round(100 * (1 - total / full), 5),
                    wall_ms=round(1000 * elapsed, 3), cpu_ms=round(1000 * used, 3),
                    base_bytes=cached.stat().st_size if cached.exists() else 0,
                    stage_bytes=sum(p.stat().st_size for p in stage.iterdir()),
                    decode_ms=round(decoder.get('wall_ms', 0), 3),
                    decode_cpu_ms=round(decoder.get('cpu_ms', 0), 3),
                    decoder_kib=decoder.get('rss_kib', 0))


if __name__ == '__main__':
    writer = None
    for case, base, target in pairs(Path(sys.argv[1]), Path(sys.argv[2]).resolve()):
        pair = Pair(base, target, encode(base, target))
        for run in range(1, 11):
            for path in ['cold', 'warm', 'diagnostic'] + (
                    ['disconnect', 'corrupt'] if case == 'text' else []):
                row = trial(pair, case, run, path)
                if writer is None:
                    writer = csv.DictWriter(sys.stdout, fieldnames=row, lineterminator='\n')
                    writer.writeheader()
                writer.writerow(row)
                sys.stdout.flush()
        print(case, len(pair.patch), 'patch bytes', file=sys.stderr)
