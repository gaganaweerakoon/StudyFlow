# Pip desktop and chat · #152

[Release board](../README.md) · [Requirements](../window.md) · [Draft PR #158](https://github.com/gaganaweerakoon/StudyFlow/pull/158) · [Exact push history and verification](https://github.com/gaganaweerakoon/StudyFlow/issues/152)

**Windows device evidence pending.** Tested implementation e780d079b2b905aa8755eaf2eb67a2e1327499dc. Work on `work/pip-interface` targets `integration/next`. Started at 50e583e on 975cd92. The archive supplied selected parts of 6c20656 and 73049fb. The Study Tools removal in 58ada02 and the archive’s smoke edits were excluded.

## Try it with a disposable profile

Open AI Assistant or the floating chat. In Study Chats, open Pip in a separate window. The main window still owns the draft, history, settings, key, outbound checks, review dialogs and writes. Use Expand to return to the full chat for Study Tools, Study this reply and sensitive results.

In Windows, use the tray menu or Alt+P. Choose Capture if the shortcut is taken. Drag a rectangle, or move the pointer with arrows and press Enter to mark each corner. Shift increases the step. Escape, right-click, focus loss and tiny selections discard the operation. Inspect the preview before sending. Enlarge or remove it, add a question or use the image alone. Image-only review requires the image to remain selected.

## Integration contract

- `.studyflow-preview/src/main.offline.tsx` checks the native label before importing the workspace. The detached webview has a separate incognito profile and only event subscribe/unsubscribe permissions. The offline app command handler allows it only `pip_action`.
- `FloatingAssistant` mounts the bridge independently of chat visibility. The native instance, client nonce, controller lifetime, chat session, view revision and intent sequence fence delayed events. A missing owner clears the detached view after a heartbeat timeout. Pending sends are never replayed across a reconnect.
- `AssistantChat` keeps the main-only Context button mounted during requests. #150 supplies `WorkspaceContext`, the controller’s `windowMessages` projection, image-only consent, request construction and cancellation restoration. The isolated checkout uses a disabled button and an empty transcript until those exports are present. Verify both branches together. A private answer opens in StudyFlow. The detached view never receives a raw conversation or source bundle.
- Only the selected RGBA rectangle reaches the main window. It prepares one normal image attachment and sends a bounded thumbnail to the detached view. Capture attempts are invalidated across changes to permissions, conversation, request or composer. No clipboard, temporary image file or background capture is used.
- #151 supplies the shared motion tokens. App and OS reduction suppress feedback transitions. #153 catalog registration is already staged by the coordinator in b470b66.

## Evidence

Linux, Node 24, Bun 1.4.5, locked dependencies. Browser runs use Chromium with disposable storage, intercepted IPC and synthetic crops. The browser scale factor of 1.5 is distinct from physical monitor DPI.

- Production chat checks at widths 320, 368, 550, 930 and 1440 CSS pixels covered drafts, preview, Escape, removal, history and a local agenda query. No horizontal overflow in the measured chat surfaces. The shared Today’s plan toast can briefly cover the composer.
- Final window suite passed 10/10 with no skips on each build (isolated and combined). Seven production-browser cases and three protocol cases covered keyboard capture, shortcut conflict, duplicate events, delayed send, profile replacement, temporary chat, stale actions, revocation during capture and owner loss. Combined mode also required Context, an authorized plain-text answer, history revocation and mandatory image-only review. Unchecking the sole image disabled approval. The approved synthetic request contained one image, no text, history, tools or workspace access.
- The existing Pip suite initially passed 248/249 with a keyboard citation timeout during concurrent compilation. The unchanged evidence file passed 6/6 on retry. The final full serial run passed 249/249 with no skips. No privacy assertions were removed.
- Locked Linux storage and assistant tests passed 33, with one ignored crash child. Isolated selection geometry passed 3/3, command and cancellation guards passed 2/2, and the full offline app and test code passed Windows GNU cross-compilation checks on Linux (Rust 1.101.0). The only warning concerned existing Google Calendar imports.
- Final disposable rehearsal combined b470b66, #150 3221c41, #151 274d6a6 and the interface at e780d07. The offline build, preparation, pip-check and required Context smoke passed. The full offline Windows-target check with TAURI_CONFIG passed again on this combination. No linked Windows binary was executed.
- Root lint, preview TypeScript, frozen dependency installation, ownership tests and whitespace checks passed. Chromium exposed a timing issue on resize. A 720×520 measurement briefly reported the 660px-high layout. After a frame the composer bottom was 413px. The test now waits for the requested size and a paint before checking the same fit and overflow requirements. Final detached sizes were 270×310, 340×390, 460×660, 720×520 and 900×780 CSS pixels.

Run the [common gates](../verification.md), then run these from the built checkout with the driver variables configured. Use the first invocation on the isolated branch and the remaining two with #150 present.

```sh
node --test tests/next/window/*.test.mjs
PIP_COMBINED=1 node --test tests/next/window/*.test.mjs
PIP_REQUIRE_CONTEXT=1 node offline/pip-learning.cjs
```

## Windows handoff

No Windows desktop was attached. Windows version and actual display scales remain unmeasured. In a combined checkout after building the offline frontend, run these in PowerShell without publishing or packaging.

```powershell
$env:TAURI_CONFIG = Get-Content src-tauri/tauri.offline.conf.json -Raw
cargo test --locked --manifest-path src-tauri/Cargo.toml -p studyflow --no-default-features --features offline
```

1. On synthetic displays record Windows and WebView2 versions, resolutions, origins and scale factors. Exercise 100%, 125%, 150% and 200% with a secondary display left of and above primary, including a cross-display crop. Compare a numbered grid to the exact selected boundaries.
2. Verify Alt+P from another app with StudyFlow minimized and hidden. Occupy the shortcut before launch, use the visible fallback, then relaunch with the key free. Verify keyboard selection, empty selection, repeated keydown, Escape, display change and cancellation during permission loss.
3. Reopen from tray and main repeatedly. Confirm one window, restore after minimize, close during capture, then restart with a different disposable profile. Check for stale pixels, draft leakage, duplicate requests and focus loss. Verify the focus timer still works with the IPC guard.
4. Use a provider double. Verify zero dispatch before approval, on cancel and after revocation. Verify one isolated image after approval, no tools, no hidden history, and the expected private-reply handoff. Recheck Study Tools, context, temporary chat and reviewed changes.

Rollback through review by reverting the window lane together, preserving unrelated native registrations. No workspace migration or downgrade is required. Leave #152 open for combined verification.

### Automated Windows smoke for the coordinator

Use a disposable interactive Windows Actions VM and the same clean synthetic Offline executable/profile setup as `offline/windows-ui.py`. Set `TEST_APP` to that executable. Allow six minutes. Run separately from any other desktop input tests.

```powershell
python -m pip install pywinauto==0.6.9
python tests/next/window/native.py
```

The script scopes window handles to its own child, exercises repeated activation, minimize, restore, close and reopen, then cancels Alt+P with Escape. A second launch reserves Alt+P first and cancels the visible Capture fallback. It never selects a rectangle, reads pixels, submits a question or dumps UI text. Python syntax and the non-Windows guard were checked on Linux. Actual execution, tray interaction and physical mixed-DPI verification remain with Windows QA.

## Post-2.3.0 desktop work on work/pip-interface

Base c2418e4. The single-instance plugin runs before workspace setup in both desktop editions. The existing main-window restore handler handles subsequent launches. Child windows stay in the first process. The Windows Actions fixture now launches again with the original main minimized and hidden, checks focus and retains the same Pip handle. Locked Cargo metadata, Python compilation and ownership unit tests passed on Linux. Running the new fixture still needs a disposable interactive Windows desktop. Revert the launch commit to roll back registration and the fixture together.

Capture now buffers WM_PAINT, reveals a prepainted selector and uses DWM cloaking to keep Pip and the focus timer out of the crop. Escape restores the previous foreground unless the user switched away. Added repeated Escape, placement and foreground checks to native.py. A standalone harness compiled pip_snip.rs with the locked windows-sys 0.61.2 for x86_64-pc-windows-gnu and ran all three geometry tests on Linux. Pixel accuracy and flicker on physical displays remain unverified.

Windows toast checkpoint. Reuse the installed offline AUMID and packaged PNG, add a contextual open button and Mark as read for inbox reminders. Test notifications deep-link to notification settings and surface Windows submission failures. Quiet hours, opt-out and mute apply to the test too. Linux ran 22/22 reminder and dashboard tests plus the pure XML unit test in isolation. The Windows GNU target checked with the locked Rust dependencies. Verify the installed sender, muted banner, action callbacks and notification center on actual Windows. Activation callbacks require a running app.
