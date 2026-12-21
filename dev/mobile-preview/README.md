# StudyFlow mobile preview

The phone frame opens the Offline frontend at up to 420 × 852 pixels. The browser adapter adds a synthetic study week on first use and saves edits in local storage. Desktop backups, saved credentials and live assistant calls are unavailable in this demo.

Use Node 24 and Bun. From the repository root, run the following commands in a POSIX shell.

```sh
bun install --frozen-lockfile
npm ci --prefix .studyflow-preview
node offline/prepare.mjs
bun run build:offline
preview=$(node dev/mobile-preview/package.mjs)
python3 -m http.server 4178 --bind 127.0.0.1 --directory "$preview"
```

Open [the preview](http://127.0.0.1:4178/) in a fresh browser profile reserved for sample data. Reload to revisit edits. Use another fresh profile to start over.

Each run of the packaging script creates its own ignored folder under `build/`. The original `dist/` remains unchanged.
