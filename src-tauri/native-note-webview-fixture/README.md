# Opt-in native note WebView fixture

This is a separate Tauri executable for synthetic acceptance only. It has its
own app identifier and asset directory, requires the explicit
`fixture-webview` Cargo feature, and is not registered in the StudyFlow
binary, production configuration, or installer. A dedicated workflow builds
and runs this fixture independently. It does not mount the
production Notes view or migrate a workspace. It uses no provider, OAuth,
account, credential, remote API, or packages beyond the existing locked
dependencies. The desktop runtime is required; do not run it against a live
workspace.

Run only on a fresh **GitHub-hosted `windows-2025`** runner with the
Rust MSVC toolchain, C toolchain, PowerShell 7, and installed WebView2 Runtime.
Do not run on personal, persistent, managed, or self-hosted machines.
From the repository root:

```powershell
cargo build --locked --manifest-path src-tauri/Cargo.toml -p studyflow-native-note-webview-fixture --features fixture-webview
pwsh -NoProfile -File src-tauri/native-note-webview-fixture/scripts/run-windows.ps1 -Executable src-tauri/target/debug/studyflow-native-note-webview-fixture.exe
```

The driver creates a random UUID session, requires a new temp-root child
directory on first launch, and starts four processes with separate WebView
data directories. The same two synthetic SQLite databases live in the validated
session directory, with the original workspace ID pinned in a local fixture
marker across all four launches. No IPC accepts a path, uses real workspace
data, or writes through the production-shaped `save_snapshot` command.

[WebView2 loader options](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/webview2-idl#CreateCoreWebView2EnvironmentWithOptions)
can be redirected by environment and registry. The driver refuses inherited
`WEBVIEW2_*` / `COREWEBVIEW2_*` environment names and any nonempty WebView2
policy key in HKCU/HKLM, read before each launch in both registry views.
Registry access failures also stop the fixture. The executable independently
checks those environment prefixes and the launcher's per-session marker
before creating any profile. Hosted environment markers are guardrails, not
a substitute for CI actually pinning a fresh GitHub-hosted Windows runner.
The pinned fixture sets the expected per-phase directory but does not query
an authoritative post-init WebView2 `UserDataFolder` getter. The isolated
runner and preflight are therefore required; do not interpret this as actual
runtime-path attestation or permission to launch on any personal machine.

1. **Interrupt:** authenticate the synthetic versioned raw wire at revision 1,
   reject a stale binding and invalid JSON, and verify an unrelated Unicode/
   CRLF task edit through typed ordinary CAS and a fresh SQLite connection.
   Revision 2 becomes the only allowed baseline for the reviewed note. The
   host rejects a stale ordinary retry, stale scope, and wrong chapter.
   SQLite commits the note and its pending receipt at revision 3. The held
   v1 handle writes only its own test database. The process exits 48 before
   returning the note acknowledgment or reading back the note.
2. **Resume:** the actual wire and independent SQLite proof both recover the
   pending operation. An ordinary write at the *current* revision is refused
   by the native receipt fence. A changed retry is refused, and an exact
   retry returns the original receipt rather than creating a duplicate.
   ACK before proof or without the miniature renderer merge is refused.
   The renderer preserves its held in-memory edit, then verifies the
   post-ACK head before reporting success.
3. **Reopen:** a fresh process and native proof first confirm one exact
   Unicode/CRLF note, the same-title neighbor, unchanged v1 data, the earlier
   ordinary edit and no pending fence. Only after that same-process gate
   may the renderer submit the unrelated post-note ordinary edit. The
   typed ACK must match version, original scope and next revision; a fresh
   SQLite head must match the entire intended snapshot. A stale replay is
   rejected and native checks confirm revision 4 before the pass marker.
4. **Wire reopen:** an independent fourth process verifies the same pinned
   workspace ID/generation and exact durable revision 4. The native and
   renderer checks both require the exact reviewed note and both unrelated
   changes. An ordinary write at the current revision is disabled here;
   this phase only writes its pass marker after native verification.

The miniature WebView compares the parsed *actual* SQLite JSON with the
intended fixture state. Native raw SHA is never presented as a JS digest.
This module trusts the Rust rejection rules for raw JSON and is **not**
the actual Notes/AppProvider TypeScript decoder or an app integration.

The local logic check below uses simulated IPC only; passing it does not
prove anything about native Tauri/WebView execution:

```sh
node --test src-tauri/native-note-webview-fixture/scripts/flow.test.mjs
```

The fixture's held in-memory edit verifies renderer merge ordering; the
two separate ordinary task edits exercise persisted proof before and after
the note. Before mounting a production save, route actual Notes and all
workspace writers through a single storage authority, verify migration and
old-open writers, and run credential-free acceptance through the real
Notes view, not this miniature.
