# Opt-in native note WebView fixture

This is a separate Tauri executable for synthetic acceptance only. It has its
own app identifier and asset directory, requires the explicit
`fixture-webview` Cargo feature, and is not registered in the StudyFlow
binary, configuration, installer, or existing CI. It does not mount the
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
directory on first launch, and starts three processes with separate WebView
data directories. The same two synthetic SQLite databases live in the validated
session directory across all launches. No IPC accepts a path or writes a
generic Workspace snapshot.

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

1. **Interrupt:** the actual WebView calls a narrow typed Tauri command with
   frozen synthetic reviewed text. Old-scope, wrong chapter, and generic
   ordinary-save requests are rejected. SQLite commits one note and pending
   receipt. A held-open v1 handle writes only its own test database; opening
   the candidate as v1 (or vice versa) fails. The process exits with status 48
   before returning a save acknowledgment or reading back the note.
2. **Resume:** actual startup discovers the receipt. The WebView sees no
   success before verification. Fresh native SQLite readback has no source
   draft argument. A changed retry is rejected, an exact retry returns the
   same note/revision, and ACK before proof or with a missing renderer merge
   is rejected. The miniature renderer applies the verified note and preserves
   a held unrelated in-memory edit before ACK. It then displays success,
   writes a stage pass marker after native checks, and exits 0.
3. **Reopen:** the disposable desktop checks the acknowledged state
   independently: exactly one imported note despite a same-title neighbor,
   exact Sinhala/Unicode/CRLF body and chapter, original unrelated workspace
   data, unchanged v1 Workspace, and no pending receipt. Only then does it
   write the pass marker and exit 0.

The local logic check below uses simulated IPC only; passing it does not
prove anything about native Tauri/WebView execution:

```sh
node --test src-tauri/native-note-webview-fixture/scripts/flow.test.mjs
```

The separate fixture neither saves arbitrary ordinary edits nor tests a
production renderer migration or merge. The held edit check is an in-memory
renderer invariant, not a claim that ordinary edits persisted. Before any
mounted save can ship, route production restore/regular save/leave/close and
Pip through one storage authority, verify upgrades and old-open writers in the
actual application, and run a credential-free WebView acceptance in a
disposable Windows profile.
