# Detached Pip and Windows integration

[Issue #152](https://github.com/gaganaweerakoon/StudyFlow/issues/152) · [Draft PR #161](https://github.com/gaganaweerakoon/StudyFlow/pull/161) · [Verification](../verification.md)

Branch `work/pip-interface` targets `integration/next` at 05c66ca. This handoff supersedes the 2.3.0 window protocol. Both editions register the single-instance plugin before opening the workspace. Offline owns the tray, detached chat, region capture and Windows reminders.

## Lifecycle and shared component contract

- From AI Assistant or the floating launcher, choose **Open Pip in a separate window**. The desktop host alongside reminder delivery mounts the existing AssistantChat under the live providers. It passes the optional detached flag from #151. The integration base uses the full-page chat with compact styles and settings hidden. The return button opens the full chat in StudyFlow.
- Main stays editable. Both views dispatch directly to the same assistant controller on the same JavaScript thread. Authorization, credentials, saved history, drafts, files, streaming, retry, stop and workspace writes stay with that owner. There is no secondary app bootstrap, snapshot transport, draft replay or extra notification scheduler. Context and approval dialogs live in StudyFlow. A menu portaled to the owner brings it forward. See #151 for the optional same-document menu container.
- Rust accepts a single pending blank related webview request, denies navigation away from the blank document and grants the child no app commands. The portal clears the opener reference and copies loaded styles and presentation attributes. It watches theme changes, waits for layout and gives fonts up to 750 ms before revealing the window. A failed reveal returns to the main chat.
- A generation identifies the native window. Late close events cannot tear down a newer host. Closing Pip leaves the controller and in-flight reply alive. Closing main tears down its children. Normal restarts use existing workspace recovery. Temporary chats, unsent drafts and attachment bytes have no new disk persistence. Only logical window size and physical position are saved, with work-area checks for changed monitor layouts.
- Alt+P uses a per-monitor-aware selection thread. The selector starts transparent, paints a buffered frame and waits for composition. Pip and the focus overlay are temporarily cloaked. The selector closes before reading the selected pixels. Escape, focus loss, invalid rectangles and changed permissions discard the selection. Only a successful crop becomes an attachment. It waits for explicit send and review. No screen file, clipboard or live provider is used.
- Windows notifications reuse the Offline application identifier and bundled icon. Open follows the inbox destination. Mark as read leaves the workspace in place. A delivery test opens notification settings. The test honors opt-out, quiet hours and sound and reports submission or failure. Windows controls banner display. In-process activation is limited to the running application and the latest 32 native toast objects.

## Linux verification

Use the common gates and driver variables in the verification guide. The browser fixture runs the built Offline app with synthetic storage, intercepted IPC and no provider access.

```sh
node --test tests/next/window/*.test.mjs
PIP_REQUIRE_CONTEXT=1 node offline/pip-learning.cjs
(cd .studyflow-preview && node --import tsx --test dashboard.test.mjs reminders.test.ts)
```

- The isolated production build passed all 15 window tests without skips, including actual Chromium popups around the real controller, double activation and double send, cancellation and delayed events, permissions, file retry, close during streaming, theme changes and native test-notification events. The restart case reloads the owner with a saved answer, selects its thread in history and verifies zero new requests. The controller starts a new chat after restart, so expecting the saved thread to be active was incorrect.
- A disposable combined Offline build with #159 at 75aa6ca and #160 at f3f9646 also passed all 15 window tests without skips. This run exercised the detached component and sent-file preview, including revocation. No peer branch was merged into the PR.
- Root lint, preview TypeScript, Offline preparation and source checks, production build, required Context and Study Tools browser smoke, six ownership tests and the PR scope check passed. The native fixture compiles as Python and exits on Linux. It also checks saved window bounds on reopen, allowing two pixels of DPI rounding.
- Existing Pip, intelligence and scheduling suite passed 291/291 without skips. Reminder and dashboard tests passed 22/22. Locked storage and assistant tests passed 33, with one ignored crash child.
- Isolated Rust harnesses ran three physical rectangle cases, two command and cancellation guards and the toast XML test. The Windows GNU target typechecked both editions including test code. The cross-check does not link or execute a Windows application.
- Chromium measurements use 1.5 device scale and viewport sizes 270×310, 340×390, 460×660, 720×520 and 900×780. The native minimum is 340×390 logical pixels. An early compact-layout failure led to a scrollable header and smaller composer. The original history test assumed search was present in short lists. The integration chat only offers search above three conversations, so both builds now check the accessible history panel.

## Pending Windows verification

Use a disposable interactive Windows Actions desktop and a fresh synthetic Offline profile. Set TEST_APP to the test executable. Run separately from other desktop input tests. The fixture scopes handles to its child process and cancels selections without reading the desktop.

```powershell
$env:TAURI_CONFIG = Get-Content src-tauri/tauri.offline.conf.json -Raw
cargo test --locked --manifest-path src-tauri/Cargo.toml -p studyflow --no-default-features --features offline
python -m pip install pywinauto==0.6.9
python tests/next/window/native.py
```

1. Record OS and WebView2 versions. Verify one process and worker set across rapid launches, minimized and hidden main reactivation, tray commands and a live focus timer. Reopen Pip during streaming. Check native close, owner exit and restart with a changed display layout.
2. Check the first frame, resizing and menu placement under light, dark and custom typography. With a provider double, review or cancel a file and an image, close during a reply, then reopen and stop. Check saved history after restart and absence of temporary content.
3. Use a numbered grid on synthetic displays at 100%, 125%, 150% and 200%, including negative origins. Check cross-display crop boundaries, absence of Pip and overlay pixels, flicker, repeated Alt+P, an occupied shortcut, keyboard selection, Escape, focus restoration, display changes and privacy revocation.
4. Verify installed identity and logo, opt-out, quiet hours, muted and audible tests, OS permissions and Do not disturb. Check notification center activation while running, foreground routing, read actions and failure feedback. Cold-start activation is outside the in-process handler.

Roll back the host and its native commands together through review. The launch, capture and notification commits can be reverted independently with their tests. No database migration is required.
