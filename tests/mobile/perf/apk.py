"""Compare two local Android debug APKs with the web assets that produced them."""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
from zipfile import ZipFile


def measure(checkout):
    apk = checkout / "android/app/build/outputs/apk/debug/app-debug.apk"
    web = checkout / "android/build/web"
    revision = subprocess.check_output(
        ["git", "-C", checkout, "rev-parse", "HEAD"], text=True
    ).strip()
    subprocess.run(["apksigner", "verify", apk], check=True)
    with ZipFile(apk) as archive:
        assets = {i.filename: i for i in archive.infolist() if i.filename.startswith("assets/")}
        expected = {
            "assets/" + path.relative_to(web).as_posix(): path
            for path in web.rglob("*") if path.is_file()
        }
        if not expected or assets.keys() != expected.keys():
            raise ValueError(f"Unexpected packaged assets in {apk}")
        for name, path in expected.items():
            if archive.read(name) != path.read_bytes():
                raise ValueError(f"Asset mismatch in {apk}: {name}")
        other = {name: archive.read(name) for name in archive.namelist() if name not in assets}
        fonts = [a for a in assets.values() if a.filename.endswith((".woff", ".ttf"))]
        print(json.dumps({
            "revision": revision,
            "apkBytes": apk.stat().st_size,
            "sha256": hashlib.sha256(apk.read_bytes()).hexdigest(),
            "assets": len(assets),
            "webBytes": sum(a.file_size for a in assets.values()),
            "compressedWebBytes": sum(a.compress_size for a in assets.values()),
            "fallbackFonts": len(fonts),
            "compressedFallbackBytes": sum(a.compress_size for a in fonts),
        }))
        return other


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("base", type=Path)
    parser.add_argument("candidate", type=Path)
    args = parser.parse_args()
    if measure(args.base) != measure(args.candidate):
        raise SystemExit("The two APKs also differ outside assets/")
