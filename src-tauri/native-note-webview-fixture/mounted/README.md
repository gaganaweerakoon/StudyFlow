# Mounted Notes fixture and separate Windows harness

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

The previous C3 executable and its launcher are unchanged. The separate
Windows binary uses its own Tauri config, IPC allowlist, random sealed temp
session and app identifier. It never connects to production, migrates or
restores a workspace, or registers a generic workspace save. The mounted
ordinary lane is restricted to initial hydration, then a single exact
synthetic task edit after native close has been requested.

| Command | Invocation arguments | Return |
|---|---|---|
| mounted_notes_boot | none | version, validated phase (run/interrupt/recover/reopen), actual typed head |
| mounted_notes_read_head | binding | C2 authoritative raw wire head |
| mounted_notes_save_ordinary | request (C2 type) | typed C2 ACK |
| mounted_notes_submit_reviewed | intent (full) | version, binding, operationId, committed revision |
| mounted_notes_inspect_reviewed | intent (binding, baseline revision, operationId) | same fields plus exact verified note |
| mounted_notes_acknowledge_reviewed | receipt (binding, committed revision, operationId) | same scoped typed ACK |
| mounted_notes_request_close | none | asks the real native window to close |
| mounted_notes_finalize_close | proof (binding, revision, JS snapshot digest) | exits only after fresh native proof |
| mounted_notes_fail | none | reports a synthetic scenario failure and exits nonzero |

The **run** phase drives the actual PDF inspection, reads an approved excerpt,
and changes the real draft title, body and destination. After the note commits
natively, it adds an ordinary local task via AppProvider while the note is
still pending in React. It waits for verified note UI and keeps the task's
ordinary IPC undispatched until the actual Tauri CloseRequested event. The
native window listener prevents close synchronously before the renderer starts
its serialized flush. Native code checks the task was absent on disk before
the request, verifies the full ordinary diff adds only that synthetic task,
then independently reads the exact note, task and revision before exiting.

The runner preserves that normal run/reopen scenario, then creates a second
sealed UUID session and executes **interrupt / recover / reopen**:

1. The real PDF editor commits one exact note at the native SQLite boundary.
   Rust exits with code 48 before an IPC reply, React merge, or ACK. The
   launcher rejects any premature success marker. The baseline has a second
   note with the same title, which must survive unchanged.
2. In a fresh process, the explicit **recover** phase reads only the pinned
   generation/revision, pending receipt and independent native SQLite proof.
   It has no old draft and never calls submit. A provisional read-only
   AppProvider withholds the pending note and any save receipt. Tests send
   denied current-revision ordinary saves, early close, wrong scope/revision
   and premature ACK. A second, actual AppProvider hydrates from the full
   freshly verified snapshot while its UI and writer are still locked.
   Only a matching live React note plus typed ACK and clean fresh head
   unlocks the fixture. A lost ACK is reconciled read-only by the original
   operation, without resending the write. A delivered but invalid typed ACK remains
   fenced even when a later raw head is clean.
3. The runner adds the unrelated task only after recovery succeeds. It
   remains dirty until the actual OS close event prevents exit and flushes
   the same ordinary lane. The recovered writer keeps the previously stored
   idle clock timestamp when React re-stamps it, but rejects changed timer
   data and every other non-task divergence before CAS. A third process
   independently confirms the exact note, chapter, unchanged same-title
   neighbor and persisted task in SQLite and the real Notes view.

The separate **reopen** phase always admits the same original random lineage
and its verified prior receipt. It allows no ordinary or note writes.
The fixture does not claim to recover pre-crash in-memory edits, authorize
recovery outside an explicitly validated pending process, or enable anything
in production.

## Build and verify

Use repository CI's Node 24 and Bun 1.4.5 pins. From the repo root:

    bun install --frozen-lockfile
    bun run vite build --config src-tauri/native-note-webview-fixture/mounted/vite.config.ts
    node --import tsx --test src-tauri/native-note-webview-fixture/mounted/bridge.test.ts src-tauri/native-note-webview-fixture/mounted/native-host-contract.test.ts

Output is confined to mounted/dist. First compile the alternate bundle. Then
run the mounted hosted test from a fresh **GitHub-hosted windows-2025** runner
only (MSVC, Rust 1.95, PowerShell 7 and WebView2 Runtime):

    cargo +1.95.0 build --locked --manifest-path src-tauri/Cargo.toml -p studyflow-native-note-webview-fixture --features mounted-notes-webview --bin studyflow-mounted-notes-webview-fixture
    pwsh -NoProfile -File src-tauri/native-note-webview-fixture/scripts/run-mounted-windows.ps1 -Executable src-tauri/target/debug/studyflow-mounted-notes-webview-fixture.exe

The launcher and binary reject unexpected WebView2 override environment names.
The launcher also checks nonempty WebView2 policies in HKCU/HKLM and both
registry views before each process. Hosted CI markers are only guardrails and
the test does not attest WebView2's actual profile by querying the runtime.
Do not run on personal, persistent, managed, or self-hosted Windows machines.
The fixture embeds its alternate assets from the relative mounted/tauri.conf.json,
uses no dev server and produces no installer or published artifact.

To separately exercise the built Notes screen from Chromium with a synthetic
IPC host, set PIP_DRIVER and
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
