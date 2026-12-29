# App motion · #151

## Startup prompt

> Own work/app-motion for #151. Read AGENTS.md, this PRD and docs/next/verification.md. Measure the existing Windows offline shell and standalone Android app first. Build a small shared set of motion tokens and apply it to navigation, dialogs, drawers and ordinary feedback. Preserve keyboard behavior, timer precision and reduced motion. Use the existing design and runtime. Publish the token contract on #151 for #152, record comparable before and after measurements, push only this branch and open a PR to integration/next. Keep working through all independent checks. No releases.

## Product requirements

A learner should be able to follow where a panel came from and return to the same task without losing their place. Keep the visual identity, layout, reading position and existing controls. Start with the existing motion/react transition in StudyFlowShell.tsx, user preferences, Android styles and [#122](https://github.com/gaganaweerakoon/StudyFlow/issues/122).

- Establish timings before editing. Use the same synthetic empty and populated profiles, viewport and device before and after. Record frame drops, tap-to-interactive median and p95, layout shifts, focus restoration and interrupted navigation. Measure a repeated route sequence at least 20 times. Distinguish browser evidence from installed hardware.
- Define reusable CSS tokens for fast feedback, panel entry/exit and easing. Publish names, fallbacks and a reduced-motion example. Start with 100–160 ms feedback and 160–220 ms transitions. Tune against measurements. Prefer small transforms and opacity. Avoid stacking multiple transitions, perpetual effects or timer digit animation.
- Cover desktop sidebar and route changes, command palette, dialogs and drawers. Cover Android navigation, onboarding, sheets and dismissal. Give #152 the same defaults for Pip. No layout redesign, new heavy dependencies or changes to navigation, persistence or reminder logic.
- Respect the app's reduced-motion option and OS preference independently, including changes during a transition. Remove nonessential movement and delay. Actions, focus transfer, dismissal, navigation and saving must work if animation events never arrive.
- Exercise rapid back/forward, Escape, Android Back, double tap, rotation, hidden/resumed views and an active timer. Test light/dark themes, narrow phones, keyboard, zoom and long Sinhala labels. Reject focus traps, double actions, retained overlays, clipped content or obvious regression. Investigate any repeated p95 regression above 10% against a matched baseline before review.

Deliver comparable clips or frame sequences, a timing table, the token contract and regression tests. Use tests/mobile/perf/transitions.mjs, tests/standalone/layout.cjs and focused desktop checks. Use dedicated motion files and shell paths in the map. Request any needed PhoneApp.tsx wiring from #153.
