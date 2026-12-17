"""Allow only the Tauri bundler's NSIS marker patch in the installed binary."""
from pathlib import Path
import sys


def matches(installed, raw):
    if installed == raw:
        return True
    if len(installed) != len(raw):
        return False
    marker = b'__TAURI_BUNDLE_TYPE_VAR_UNK'
    pos = raw.find(marker)
    while pos >= 0:
        if installed == raw[:pos] + b'__TAURI_BUNDLE_TYPE_VAR_NSS' + raw[pos + len(marker):]:
            return True
        pos = raw.find(marker, pos + 1)
    return False


if __name__ == '__main__':
    if not matches(Path(sys.argv[1]).read_bytes(), Path(sys.argv[2]).read_bytes()):
        raise SystemExit('Installed app differs beyond the Tauri NSIS bundle marker')
    print('Verified installed application against the Windows build')
