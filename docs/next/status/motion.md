# Shared Pip chat and composer

[Assignment](../motion.md) · [Issue #151](https://github.com/gaganaweerakoon/StudyFlow/issues/151) · [Verification](../verification.md)

pricklyDev · `work/app-motion` → `integration/next` · [Draft PR #159](https://github.com/gaganaweerakoon/StudyFlow/pull/159)

See [Pip redesign after 2.3.0](#pip-redesign-after-230) for the current
component contract and checks. The following motion notes predate this work.

## Baseline

Both production web bundles built from 4f2e392 using Node 24 and Bun 1.4.5.
In disposable Chromium, the desktop palette lost opener focus on all 20
dismissals in the empty profile. Shift+Tab escaped the overlay. The sidebar
changed width 4–7 times per toggle in a 300-task profile. The Android
transition test timed out on retired markup (`.home-day`). The replacement
waits for a visible Home button and exercises 20 cycles in each OS mode.
The layout suite initially timed out looking for Study tools after returning to Pip.

## Shared contract for #152

Use the tokens in `.studyflow-preview/src/motion/tokens.css` for both bundles.
Fast feedback takes 120ms, entry 180ms and exit 140ms. Use exit timing only
for elements that remain mounted. Dismiss and restore focus immediately.

```css
.pip-control {
  transition: background-color var(--sf-motion-fast, 120ms) var(--sf-ease-standard, ease);
}
.pip-panel {
  transition: opacity var(--sf-motion-enter, 180ms) var(--sf-ease-out, ease-out);
}
@starting-style { .pip-panel { opacity: .8; } }
@media (prefers-reduced-motion: reduce) {
  .pip-panel, .pip-control { transition: none; }
}
```

Reduced motion sets all durations to zero for the OS, desktop workspace
(including body portals), phone and welcome screen. Test with
`node tests/next/motion/tokens.mjs` using the verification guide's environment.
Next steps include keyboard-safe overlays, sidebar layout, route feedback,
matched measurements, visual sequences and device verification. Push SHAs
and check results are recorded on #151.

## Phone checkpoint

The standalone bundle now uses the shared stylesheet for visible routes,
opaque sheets, pickers, onboarding, presses and status feedback. Android
Back closes the onboarding picker first. Reopening More resets its scroll
offset and landscape backdrop taps dismiss the sheet. PhoneApp, storage
and timer behavior remain with #153. No shared-file edits were needed.

Chromium passed the Android motion regression, both focus-saver scenarios
and 20 route/sheet cycles per OS mode. Updating the layout driver for
current accessible names, tabs and pickers allowed all 270 layouts to run.
The zero-issue assertion still fails. The original bundle showed 1,031
small-control reports plus 5 overflow reports, the candidate 1,030 plus
the same 5. See #149 for the target-size decision. No assertion was relaxed.

## Desktop checkpoint

The Offline shell now fades in the current route without a blank first
frame or a transformed containing block. The sidebar commits width once.
The palette and navigation drawer use native modal focus and synchronous
cleanup. Pickers focus before paint. Live reduced motion cancels running
transitions, including portal content. Progress uses transforms and no
timer text changes depend on animation. The motion CSS uses starting styles,
so older engines can render the final state immediately.

On the production bundle, `tests/next/motion/desktop.mjs` passed with an
in-memory host. It checked four rail toggles, Ctrl+K, Shift+Tab, Escape,
one task save with paused animation playback, rapid navigation, app and OS
changes, picker focus, Planner, resizing the drawer, and a simulated 90s
suspension, pause and completion with an active timer. The first benchmark
restored focus 20/20 on each profile vs 0/20 before. Host variability requires
interleaved runs before reporting latency. The coordinator assigned #151
the 48px CSS follow-up. #153 has the request to reveal the selected date on
Planner view changes in the narrow stacked layout.

## Pip redesign after 2.3.0

The release map at 05c66ca assigns both chat entry points and the shared
visual components to #151. The desktop engineer retains window lifecycle,
projection, capture and synchronization. The intelligence engineer owns the
controller and its activity and file access contracts.

### Component contract for the desktop and intelligence engineers

Import from `src/components/ui/pip/Conversation` inside the offline app. Render
`CompactConversation` from the adjacent fixture in a disposable test root.
The isolated fixture passed TypeScript using the preview tsconfig. No provider
or bridge is required. Keep the existing theme tokens and load the regular fonts.

- Pass filtered display text or the existing safe Markdown renderer as children
  of MessageBubble. Supply side, label and optional epoch milliseconds in `at`.
  Omit missing times. Never derive a date from a conversation's position.
- Pass ExecutionActivity ordered, display-safe steps scoped to this turn with
  stable id, short label and running, done, failed or stopped state. Replace the
  array on updates, clear it on revocation and omit private prompts or sources.
- DraftInput takes native textarea props, a ref, controlled value and handlers.
  The host owns IME, shortcuts and draft synchronization. SendControl accepts
  busy, disabled and onStop. Pass onSend outside a form. Inside a form omit
  onSend to submit once. Busy always leaves Stop available.
- Keep approval, persistence and requests in the existing main controller.
  A detached webview should dispatch only its existing allowed intents.

### Main surface and detached host

Use `<AssistantChat detached />` in the normal provider tree. Give the parent
a definite height and width. No window launch or settings action is shown in
detached mode. Keep onClose for the small in-app launcher only. The view reads
activityFor(id) and failedAttempt.activity when available. No second writer.
The new layout replaces the prior provider badge. Timestamps are scoped to
turns observed in the current thread and failures with recorded times.

Both editions resolve shadcn/ui and React in their own app trees. Keep the
matching component sources in sync. The connected app imports the Offline
styles. The host must supply its normal app, auth and assistant providers.

When #150 is present, both entry points load TurnActivity and SentAttachments
from the local assistant/components/TurnDetails module. TurnActivity owns
the disclosure and live status. Pass the ordered steps to ActivityList.
SentAttachments handles lookup and revocation. On an older controller the
transcript keeps the attachment label and explains why it cannot be opened.
No activity is synthesized. The connected and Offline setup labels are neutral.

### Reproduce the visual and accessibility checks

After `bun run build:offline`, set PIP_DRIVER and PIP_CHROMIUM per the
[verification guide](../verification.md). Set PIP_AXE to the absolute path
of axe.min.js for accessibility checks and PIP_CAPTURES to an empty local
directory for screenshots. Use a disposable browser with synthetic records.

```sh
node --test tests/next/motion/workspace.test.mjs
```

The mounted test uses the normal controller and compiled CSS. It checks the
welcome and rich reply in all nine themes at 360×700 and 600×820 detached
and 1366×820 full width. That gives 54 layout checks and, with PIP_AXE,
54 WCAG 2.0 and 2.1 A/AA scans of the visible chat. Another four axe
checks cover a multiline draft, an attached draft and a document on its own
at the minimum 340×390 detached size, plus a retried message at 360×700.
Screenshots cover light, dark and forest plus history and recovery. It also exercises keyboard focus,
multiline input, command selection, edit, rename, preview, code and math copy,
line numbers, wrapping, reduced motion, a rejected send and one explicit
retry. The combined run additionally opens a sent file and revokes access.

### Verification notes

The combined run with #150 at 970f1e0 exposed a race. Aborting a request
could switch the focused Stop button to submit before the click completed.
Both editions prevent the default action. The test counts form submissions
on Stop and fails if another approval dialog opens. The same run caught
a mismatch between the visible and accessible Save to Notes labels.

Code checkpoint 60ea3e2 passed the workspace matrix with and without #150.
Two more combined mounts exercised desktop and connected file handling,
inert text and unavailable files after restart. Production builds were
visually checked at 1440×900 with synthetic IPC and the connected demo.

At the 340×390 minimum in pip_window.rs, the composer originally put Send
below the fold for a long draft with a file. The detached layout now measures
the area below the toolbar, compacts the welcome and scrolls quick file actions
horizontally. Hit testing verifies that the center of Send remains reachable.
The composer shows file details before dispatch. After sending, the filename
is the visible label for opening a preview. Text file buttons use a document
icon and show the full text in the preview dialog.

The base at 05c66ca still checks the deleted provider badge in
offline/features/context/apply.test.mjs. With #150 at f3f9646 the replacement
check and the other six context cases passed using
`node --import tsx --test offline/features/context/*.test.mjs`. That branch
also runs its own mounted file checks against the shared chat when present.

### Host window and keyboard focus

With the #152 host at 2b10b14 and #150 at f3f9646, the desktop window
mounts the chat in a second document through a portal. Chat options,
thread actions and privacy preferences now use that document as their
portal target. Approval and workspace review stay with the main window.
Escape from editing returns focus in the document where the edit started.
The command list can extend above a scrollable composer. Close it after
the outside click so that moving the composer cannot cancel that click.

The workspace suite includes a second-document test independent of the
native window host. It checks that commands are reachable, the main window
has no duplicate options menu, keyboard focus enters and returns, and
privacy, editing and rename work inside the popup. Run the desktop owner's
`node --test tests/next/window/*.test.mjs` on the combined Offline build too.

Native Windows, installed apps, live providers and Rust checks were outside
this Linux browser run. See #151 and the draft for the latest SHA and results.
