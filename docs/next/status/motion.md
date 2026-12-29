# Add accessible motion across the desktop and Android app

[Start here](../motion.md) · [Assigned issue #151](https://github.com/gaganaweerakoon/StudyFlow/issues/151) · [Team board](../README.md)

**Ready for implementation** · pricklyDev · `work/app-motion` → `integration/next`

Initial integration commit 975cd92 includes Pip ab257ee. Follow [the verification guide](../verification.md). Record the pushed SHA on the issue and update this file with new evidence on each handoff.

- [ ] Baseline app navigation, dialogs and controls on desktop and Android.
- [ ] Implement shared motion tokens, keyboard-safe transitions and immediate reduced motion.
- [ ] Verify interrupted navigation, timers, focus, long lists and #122 with before/after timings.

Start with an unchanged timing run. Share motion variables and reduced-motion defaults on #151. Preserve the pre-existing shell transition where it works.
