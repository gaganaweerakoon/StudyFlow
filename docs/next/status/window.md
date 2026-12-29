# Integrate the Pip interface, separate window and Alt+P capture

[Start here](../window.md) · [Assigned issue #152](https://github.com/gaganaweerakoon/StudyFlow/issues/152) · [Team board](../README.md)

**Ready for implementation** · weerakoonchetheka-dot · `work/pip-interface` → `integration/next`

Initial integration commit 975cd92 includes Pip ab257ee. Follow [the verification guide](../verification.md). Record the pushed SHA on the issue and update this file with new evidence on each handoff.

- [ ] Port targeted pieces of 6c20656 and 73049fb. Preserve Study Tools and Study this reply.
- [ ] Keep a single chat owner. Add preview, remove, cancel, explicit send and shortcut fallback.
- [ ] Verify profile isolation, multi-monitor DPI, keyboard and repeated open/close in Windows.

Read the archived window diff before coding. Fetch archive/next/pip-window-capture and preserve the main Study Tools entry and privacy review. Send #150 the required controller interface and agree the mount point.
