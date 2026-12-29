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
