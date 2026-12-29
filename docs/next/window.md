# Pip interface, window and shortcut · #152

## Startup prompt

> Own work/pip-interface for #152. Read AGENTS.md and the next release board. Inspect archive/next/pip-window-capture at 6c20656. Port the detached window, deliberate Alt+P region selection and image-only question support into the new base. Preserve Study Tools, Study this reply and the existing consent tests. Coordinate the controller and context-panel contract with #150 and motion with #151. Exercise disconnects, discard, stale session rejection, DPI and keyboard controls. Push only your branch and open a PR to integration/next with evidence. Never publish or merge.

## Product requirements

A student can consult Pip without leaving another app, select a region deliberately and inspect it before sending. The main StudyFlow window remains the only owner of chat state, storage, provider credentials and writes.

1. Review the archived changes with `git show 6c20656` and `git show 73049fb`. Port selected changes manually. Omit 58ada02's Study Tools removal and weakened smoke coverage. Preserve current privacy gates, source review, chat history controls, keyboard navigation, zoom and composer drafts.
2. Provide discoverable separate-window and capture controls. Reopen or focus an existing window, including from the tray. Maintain a bounded view of the active conversation. Reject old session IDs and out-of-order events. Clear projection and attachment previews on profile change, reset or revocation. Sensitive approvals stay in the main window.
3. Alt+P starts user-selected capture only on supported desktops. Provide a visible fallback if registration fails. Escape or an empty selection discards pixels. A valid crop shows one removable attachment. Never auto-send, retain full-screen data or log pixels. Reject late captures if attachment permission, chat, profile or active request changed.
4. Support image-only questions with one image through #150's existing request path. Recheck permission before sending. No second provider call or duplicate submission from the two windows. Explicit review and cancellation remain available.
5. Confirm the context panel export with #150 and mount it in AssistantChat. Coordinate token names with #151. The existing offline/pip-learning.cjs smoke suite stays intact. Add separate window tests in tests/next/window.

Verify multiple monitors including negative coordinates, mixed DPI, shortcuts already in use, disabled attachments, minimized and hidden main window, keyboard-only use and repeated launch, close and reconnect. Prove one active writer, no stale content and no outbound request after cancel. Report the Windows version and scale factors. Restrict native capabilities to the required window and commands. Native registration and permission paths are the only intended Cargo or main.rs edits.
