# Detached Pip, capture, single instance and Windows notifications

weerakoonchetheka-dot · [#152](https://github.com/gaganaweerakoon/StudyFlow/issues/152) · lane window

## Startup prompt

Work independently on work/pip-interface. Fetch origin, resume the latest pushed work and read [contracts](README.md) and [AGENTS.md](../../AGENTS.md). Own the decisions and implementation below through verification. Do not wait for another engineer.

Own PipWindow, pipDesktop, native IPC, capture, desktop bootstrap, reminder delivery and Windows settings. Mount #151’s shared chat in detached mode with all controls except settings. Keep a single source of truth for drafts, active chat, files, streaming, retry and cancellation. If concurrent editing is unsafe, disable main chat with a return action. Restore on close or crash. Synchronize theme before first paint and on change. Use a local host fixture while the shared surface evolves.

Eliminate Alt+P flicker, restore focus on Escape, and test mixed DPI and multiple monitors. Relaunch must activate the existing main window including tray and minimized states without duplicating services or blocking auxiliary windows. Improve Windows toast identity, icon, contextual content, activation and test feedback. Respect permissions, quiet hours and mute. Test IPC boundaries, repeated launches, capture cancellation and close during generation. Report Windows-only checks separately.

Run [verification](verification.md) and node scripts/next/ownership.mjs after committing. Push your branch and update the draft PR to integration/next with test evidence and limitations. Reference #152.
