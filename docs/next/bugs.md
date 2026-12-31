# Focus recovery, Pomodoro defaults, clock layout and sound

chakablast812 · [#153](https://github.com/gaganaweerakoon/StudyFlow/issues/153) · lane bugs

## Startup prompt

Work independently on work/bug-fixes. Fetch origin, resume the latest pushed work and read [contracts](README.md) and [AGENTS.md](../../AGENTS.md). Own the decisions and implementation below through verification. Do not wait for another engineer.

Own both AppContext timer integrations, focus views, shared PomodoroControls, history and audio. Detect suspicious unattended runs at startup, resume, wake and focus. Show an accessible recovery dialog with session, subject, elapsed time, continue, finish now and validated end date/time with corrected preview. Avoid repeated prompts and duplicate history, statistics, XP or awards. Preserve pauses, legitimate long runs and cross-midnight records.

Remove Pomodoro presets. Keep the last valid study and break values, default new users to 50/10 and preserve saved choices. Keep clock geometry stable across Scheduled, Pomodoro and Custom. Replace the general chime and distinguish study and break completion with a longer 3–5 second offline alert. Respect quiet hours, mute and automatic transitions. Test sleep, restart, multiple days, invalid times, idempotent saves, persisted durations, layout bounds and audio cleanup. Use synthetic histories independently of the gallery.

Run [verification](verification.md) and node scripts/next/ownership.mjs after committing. Push your branch and update the draft PR to integration/next with test evidence and limitations. Reference #153.
