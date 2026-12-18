"""Check every recorded transfer, then emit compact rerunnable evidence."""
import csv
import json
import math
import statistics
import sys
from collections import defaultdict
from pathlib import Path

from lab import eligible, require

real = ['real-0-1', 'real-1-2', 'real-0-2']
fixture = ['text', 'style', 'native', 'dependency', 'art']
groups = defaultdict(list)
identities = {}
source = Path(sys.argv[1])
with source.open() as f:
    rows = list(csv.DictReader(f))
if 'base_sha' not in rows[0]:
    hashes = json.loads((source.parent / 'hashes.json').read_text())
    for row in rows:
        row.update(hashes[row['case']])
for r in rows:
    case, path = r['case'], r['path']
    groups[case, path].append(r)
    ids = {k: r.pop(k) for k in ('base_sha', 'target_sha', 'patch_sha', 'patch_size')}
    require(identities.setdefault(case, ids) == ids, 'artifact_drift')
    total, full = int(r['total']), int(r['full_wire'])
    require(total == sum(int(r[k]) for k in ['latest', 'policy', 'patch', 'full']), 'wire_sum')
    require(round(100 * (1-total/full), 5) == float(r['saving_pct']), 'saving')
    if path == 'cold':
        require(total == full and r['result'] == 'no_base', 'cold')
    elif path == 'diagnostic':
        require(r['result'] == 'delta' and int(r['decoder_kib']) > 0, 'decode')
    elif path in ('disconnect', 'corrupt'):
        require(r['result'] == 'patch_failed' and total > full and int(r['full']) > 0, 'fallback')
    else:
        require(path == 'warm' and r['result'] in ('delta', 'insufficient_savings'), 'route')
        require((r['result'] == 'delta') == eligible(total, full), 'threshold')
expected = {(c, p) for c in real + fixture for p in ('cold', 'warm', 'diagnostic')}
expected.update({('text', 'disconnect'), ('text', 'corrupt')})
require(set(groups) == expected, 'coverage')


def p95(group, key):
    return sorted(float(row[key]) for row in group)[math.ceil(len(group)*.95)-1]


def aggregate(group):
    return 100 * (1 - sum(int(r['total']) for r in group) / sum(int(r['full_wire']) for r in group))


def stats(cases, paths):
    group = [r for r in rows if r['case'] in cases and r['path'] in paths]
    print(paths, f'{aggregate(group):.4f}%', 'total', sum(int(r['total']) for r in group),
          'baseline', sum(int(r['full_wire']) for r in group))


for (case, path), group in groups.items():
    require(sorted(int(r['run']) for r in group) == list(range(1, 11)), 'runs')
    r = group[0]
    print(case, path, r['result'], r['total'], r['saving_pct'],
          *(p95(group, k) for k in ('wall_ms', 'cpu_ms', 'decode_ms', 'decoder_kib', 'stage_bytes')))
for cases in (real, fixture):
    print(cases)
    for paths in [['warm'], ['diagnostic'], ['cold', 'warm', 'disconnect', 'corrupt']]:
        stats(cases, paths)
    group = [r for r in rows if r['case'] in cases and r['path'] == 'diagnostic']
    print('P95 decoder ms, KiB', p95(group, 'decode_ms'), p95(group, 'decoder_kib'))
print('Small synthetic median', statistics.median(float(r['saving_pct']) for r in rows
                                                  if r['case'] in fixture[:3] and r['path'] == 'warm'))
if len(sys.argv) > 2:
    out = Path(sys.argv[2])
    out.mkdir(exist_ok=True)
    (out / 'hashes.json').write_text(json.dumps(identities, indent=2) + '\n')
    with (out / 'runs.csv').open('w', newline='') as f:
        writer = csv.DictWriter(f, fieldnames=rows[0].keys(), lineterminator='\n')
        writer.writeheader()
        writer.writerows(rows)
