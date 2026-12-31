# Accessible desktop and Android motion

[Assignment](../motion.md) · [Issue #151](https://github.com/gaganaweerakoon/StudyFlow/issues/151) · [Verification](../verification.md)

**In progress** · pricklyDev · `work/app-motion` → `integration/next` (975cd92)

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

Assigned to pricklyDev on work/app-motion, based on integration/next c2418e4.
The previous release's path checker still assigns AssistantChat.tsx to window.
The revised split places main chat presentation here and leaves window lifecycle,
projection, capture and synchronization with desktop. Coordinator action needed
for that one presentation mount if the prior map remains in effect.

### Component contract for the desktop and intelligence engineers

Import from `src/components/ui/pip/Conversation` inside the offline app. Render
`CompactConversation` from the adjacent fixture in a disposable test root.
The isolated fixture passed TypeScript using the preview tsconfig. No provider
or bridge is required. Keep the existing theme tokens and load the regular fonts.

- Pass filtered display text or the existing safe Markdown renderer as children
  of MessageBubble. Supply side, label, optional route and optional epoch ms at.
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

The updated ownership map on 05c66ca resolves the previous path conflict.
Use `<AssistantChat detached />` in the normal provider tree. Give the parent
a definite height and width. No window launch or settings action is shown in
detached mode. Keep onClose for the small in-app launcher only. The view reads
activityFor(id) and failedAttempt.activity when available. No second writer.
The new layout replaces the prior provider badge. Timestamps are scoped to
turns observed in the current thread and failures with recorded times.

The first Offline layout passed 301/301 serial Pip, scheduling and window
cases, plus the Study Tools browser smoke. The compact fixture and host
still need the combined activity, sent file, theme and accessibility runs.

### Connected and Offline conversation checkpoint

Both entry points now use TurnActivity and SentAttachments when the controller
exposes them. The integration base has neither contract yet. With 970f1e0 in
a disposable worktree, the mounted user and assistant bubbles passed the
desktop and connected attachment checks including revocation and cold reopen.
No provider badge remains. The prior source-string assertion in
offline/features/context/apply.test.mjs needs the #150 owner's update.

Run tests/next/motion/workspace.test.mjs after build:offline with PIP_DRIVER
and PIP_CHROMIUM. Optional PIP_AXE points to axe.min.js and PIP_CAPTURES to
an empty local directory. The 360, 600 and 1366 CSS pixel runs cover all nine
themes, full and detached modes, rich replies and keyboard interactions.
The first axe run found that the save button name differed from its text.
Using the visible label fixed it. The detached fixture also exposed a window
launch action at narrow widths, fixed before rerunning. All three cases
passed with 970f1e0 including the axe scans on light and dark. The app
bundles have independent React installations. Keep the matching UI sources
in sync, resolve their primitives locally and share the stylesheets.
