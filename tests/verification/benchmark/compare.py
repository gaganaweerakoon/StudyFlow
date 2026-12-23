"""Build and compare two clean StudyFlow revisions in loopback Chromium."""
import argparse
from contextlib import contextmanager
from datetime import datetime, timezone
from functools import partial
import hashlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import json
import os
from pathlib import Path
import platform
import subprocess
from threading import Thread
from time import monotonic


PERF = Path(__file__).resolve().parents[2] / "mobile/perf"
WEB = Path("android/build/web")
COMMON = ("bench", "render", "pdf", "lists", "transitions")
CANDIDATE = ("fonts", "restart")


def git(checkout, *args):
    return subprocess.check_output(
        ["git", "-C", checkout, *args], encoding="utf-8"
    ).strip()


def revision(checkout):
    if git(checkout, "status", "--porcelain", "--untracked-files=no"):
        raise ValueError(f"Tracked files differ from HEAD in {checkout}")
    return git(checkout, "rev-parse", "HEAD")


class QuietHandler(SimpleHTTPRequestHandler):
    def log_message(self, format, *args):
        pass


@contextmanager
def loopback(directory):
    handler = partial(QuietHandler, directory=directory)
    with ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        worker = Thread(target=server.serve_forever, daemon=True)
        worker.start()
        try:
            yield str(server.server_address[1])
        finally:
            server.shutdown()
            worker.join()


def version(*args):
    return subprocess.check_output(args, encoding="utf-8").strip()


def web_inventory(directory):
    return {
        path.relative_to(directory).as_posix(): {
            "bytes": path.stat().st_size,
            "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
        }
        for path in sorted(directory.rglob("*"))
        if path.is_file()
    }


def environment_file(path):
    file = Path(path)
    return file.read_text().strip() if file.is_file() else None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("baseline", type=Path, help="historical checkout")
    parser.add_argument("candidate", type=Path, help="revision under verification")
    parser.add_argument("output", type=Path, help="new directory for private evidence")
    parser.add_argument("--runs", type=int, choices=range(1, 101), default=20, metavar="1..100")
    parser.add_argument("--chromium", default="/usr/bin/chromium")
    parser.add_argument("--timeout", type=int, default=900, help="seconds per build or probe")
    parser.add_argument("--probes", nargs="+", choices=(*COMMON, *CANDIDATE, "upgrade"))
    args = parser.parse_args()
    if args.timeout < 1:
        parser.error("timeout must be positive")
    selected = set(args.probes or (*COMMON, *CANDIDATE, "upgrade"))
    baseline, candidate, output = (path.resolve() for path in (args.baseline, args.candidate, args.output))
    if baseline == candidate:
        parser.error("use separate baseline and candidate checkouts")

    checkouts = {"baseline": baseline, "candidate": candidate}
    revisions = {label: revision(checkout) for label, checkout in checkouts.items()}
    if revisions["baseline"] == revisions["candidate"]:
        parser.error("use two different revisions")

    env = dict(os.environ, CHROMIUM=args.chromium, RUNS=str(args.runs))
    env.pop("BASELINE", None)
    env.pop("PLAYWRIGHT_CORE", None)
    perf_inputs = (*COMMON, *CANDIDATE, "fixture", "launch", "recovery", "upgrade")
    playwright_package = PERF.parents[2] / "node_modules/playwright-core/package.json"

    report = {
        "mode": "loopback Chromium and synthetic IndexedDB",
        "startedUtc": datetime.now(timezone.utc).isoformat(),
        "platform": platform.platform(),
        "cpuMax": environment_file("/sys/fs/cgroup/cpu.max"),
        "memoryMax": environment_file("/sys/fs/cgroup/memory.max"),
        "node": version("node", "--version"),
        "chromium": version(args.chromium, "--version"),
        "playwrightCore": version(
            "node", "--print", f"require({json.dumps(str(playwright_package))}).version"
        ),
        "runsPerFixture": args.runs,
        "timeoutSeconds": args.timeout,
        "revisions": revisions,
        "bunLockSha256": {
            label: hashlib.sha256((checkout / "bun.lock").read_bytes()).hexdigest()
            for label, checkout in checkouts.items()
        },
        "probeSources": {
            f"{name}.mjs": hashlib.sha256((PERF / f"{name}.mjs").read_bytes()).hexdigest()
            for name in perf_inputs
        },
        "checks": [],
    }
    output.mkdir(parents=True)
    report_path = output / "run.json"

    def save():
        report_path.write_text(json.dumps(report, indent=2) + "\n")

    def run(label, name, argv, run_env):
        checkout = checkouts[label]
        log = output / f"{label}-{name}.log"
        start = monotonic()
        with log.open("w") as stream:
            try:
                finished = subprocess.run(
                    argv, cwd=checkout, env=run_env,
                    stdout=stream, stderr=subprocess.STDOUT, timeout=args.timeout,
                )
                result = finished.returncode
            except subprocess.TimeoutExpired:
                stream.write(f"\nProbe exceeded {args.timeout} seconds.\n")
                result = "timeout"
        report["checks"].append({
            "revisionLabel": label,
            "name": name,
            "command": [str(arg) for arg in argv],
            "log": log.name,
            "exit": result,
            "wallSeconds": round(monotonic() - start, 2),
        })
        save()
        print(f"{label} {name}: {result} ({log})", flush=True)
        return result == 0

    save()
    built = {}
    for label, checkout in checkouts.items():
        built[label] = run(label, "build", [
            "node", checkout / "node_modules/vite/bin/vite.js",
            "build", "--config", "vite.android.config.ts",
        ], env)
        if not built[label]:
            continue
        inventory = web_inventory(checkout / WEB)
        (output / f"{label}-assets.json").write_text(json.dumps(inventory, indent=2) + "\n")

    # Keep timing probes serial and use the same fixture sources for both builds.
    for label, checkout in checkouts.items():
        if not built[label]:
            continue
        with loopback(checkout / WEB) as port:
            probe_env = dict(env, QA_PORT=port)
            if label == "baseline":
                # The historical app predates the reduced read and row counts.
                probe_env["BASELINE"] = "1"
            for name in COMMON + (CANDIDATE if label == "candidate" else ()):
                if name in selected:
                    run(label, name, ["node", PERF / f"{name}.mjs"], probe_env)

    if all(built.values()) and "upgrade" in selected:
        run("candidate", "upgrade", ["node", PERF / "upgrade.mjs", baseline / WEB], env)

    report["finishedUtc"] = datetime.now(timezone.utc).isoformat()
    save()
    return int(any(check["exit"] != 0 for check in report["checks"]))


if __name__ == "__main__":
    raise SystemExit(main())
