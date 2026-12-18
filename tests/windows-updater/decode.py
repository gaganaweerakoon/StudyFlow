"""Linux measurement subprocess. Only run on prevalidated, lab-owned files."""
import json
import os
import resource
import subprocess
import sys
import time

source, patch, out, size = sys.argv[1:]
resource.setrlimit(resource.RLIMIT_AS, (64 << 20, 64 << 20))
resource.setrlimit(resource.RLIMIT_FSIZE, (int(size), int(size)))
resource.setrlimit(resource.RLIMIT_CPU, (8, 8))
start = time.perf_counter_ns()
subprocess.run(['xdelta3', '-d', '-D', '-R', '-B', '16777216', '-s', source, patch, out],
               timeout=10, check=True, env={'PATH': os.environ['PATH']})
usage = resource.getrusage(resource.RUSAGE_CHILDREN)
print(json.dumps({'wall_ms': (time.perf_counter_ns() - start) / 1e6,
                  'cpu_ms': 1000 * (usage.ru_utime + usage.ru_stime),
                  'rss_kib': usage.ru_maxrss}))
