# Mounted Notes fixture renderer, Stage D1

This alternate renderer mounts the real StudyFlow AppProvider, NotesView,
local PDF inspector and ReviewedPdfNoteDraft. It has its own opt-in Vite
entry and injects only synthetic auth, a nonfunctional general Pip adapter,
offline note-font detection and the explicit Notes save fixture port. It
does not import the production App shell. The build does not copy the
project's public folder or load .env/VITE credentials. It embeds the same
checked-in PDF worker and license in the alternate dist. Asset, worker and
script requests use the same app/loopback origin.

The bridge uses C1 to validate and hash the **actual** authoritative JSON
from C2's proposed versioned head. The working cursor advances only after
its own exact scoped/revision-pinned operation and independent readback.
The real AppProvider owns the serialized write queue. Inspect binds scope,
baseline revision and operation; ACK requires the exact note in committed
React state and a fresh native head with the matching pending receipt.
Unknown heads do not rebase ordinary edits. A lost ACK can release the
fixture fence only after fresh exact proof and the still-exact React merge.
The close verification control flushes through AppProvider then independently
checks its known head; this is not an OS close-request handler.

This diff does **not** register native commands, modify the previous C3
fixture executable or its launcher/profile gates, migrate a database, or
enable anything in production. It proves the renderer contract in isolation
and reserves these six commands for the next mounted-only native host:

| Command | Invocation arguments | Return |
|---|---|---|
| mounted_notes_boot | none | version, phase (run/reopen), actual typed head |
| mounted_notes_read_head | binding | C2 authoritative raw wire head |
| mounted_notes_save_ordinary | request (C2 type) | typed C2 ACK |
| mounted_notes_submit_reviewed | intent (full) | version, binding, operationId, committed revision |
| mounted_notes_inspect_reviewed | intent (binding, baseline revision, operationId) | same fields plus exact verified note |
| mounted_notes_acknowledge_reviewed | receipt (binding, committed revision, operationId) | same scoped typed ACK |

The future Windows fixture host must reject all other lanes, cache/verify the
selected operation and proof, and only open the existing sealed hosted profile
after normal WebView preflight. Native reopen must open the original random
scope and verify disk contents independently. Unknown or pending restarts are
not admitted as a writable renderer here. Actual Windows close must prevent
the close request synchronously, flush through this same serialized lane, then
allow termination only after fresh proof of both the note and the unrelated
ordinary edit. Do not enable the production save UI based on this slice.

## Build and verify

Use repository CI's Node 24 and Bun 1.4.5 pins. From the repo root:

    bun install --frozen-lockfile
    bun run vite build --config src-tauri/native-note-webview-fixture/mounted/vite.config.ts
    node --import tsx --test src-tauri/native-note-webview-fixture/mounted/bridge.test.ts

Output is confined to mounted/dist. To exercise the built actual Notes
screen before the mounted native host exists, set PIP_DRIVER and
PIP_CHROMIUM_PATH as documented in tests/notes/README.md (or provide
Playwright Core and its Chromium executable normally), then run:

    node src-tauri/native-note-webview-fixture/mounted/browser-acceptance.cjs

This serves static build artifacts briefly on a random loopback origin,
blocks other browser requests, puts an ASCII synthetic PDF into the real
local worker, edits/approves its draft, observes the real React merge and
held unrelated edit through a synthetic SQLite IPC host, and separately
reopens the bundled app. The injected IPC hook is available only in this
alternate build at exact 127.0.0.1 with explicit synthetic-ipc=1, and never
as a fallback for a failed Tauri host. No dev server, provider, real workspace,
credentials, or Windows shell/browser profile is needed for this browser
check. A passing test is not native Windows evidence.
