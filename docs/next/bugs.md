# Reliability and current defects · #153

## Startup prompt

> Own work/bug-fixes for #153. Read AGENTS.md and this PRD. Inspect the staged notification commits from #131 before editing. Validate them against the current app. Reproduce the stale Android download, then test recovery, timer, screensaver and paired regressions. Prioritize data loss, privacy and crashes. Send Pip behavior defects to #150 and window problems to #152 with reproduction steps. Fix verified defects with failing tests and separate commits. Continue through independent work, push only your branch and open a PR to integration/next. No installers, publication, production data or signing.

## Product requirements

Students should receive a useful alert, find the correct phone app and keep their work through upgrades, interruptions and reconnects. Track each defect with platform, baseline SHA, steps, expected and observed result, regression, fixed SHA and remaining risk. Existing open tickets are leads, not proof a feature is missing.

1. **Data and timers first.** Recheck strict draft-only saves and interrupted reopen (#117, #123), duplicate and stale sync receipts, conflict decisions, partial approval and attachment integrity (#95–112). Compare persisted data after restart. Preserve recovery preferences without activating new alarms. Verify frozen focused seconds, break pause/resume and expiry under clock differences. Avoid rewriting a working sync protocol.
2. **Windows alerts.** The isolated changes from ce9e9c3, 8d50c05 and ead3718 are the useful part of [#131](https://github.com/gaganaweerakoon/StudyFlow/pull/131). Do not reapply 0661089 or overwrite [#134](https://github.com/gaganaweerakoon/StudyFlow/pull/134). Test initial delivery on clean Windows, explicit denial, disabled desktop alerts, missing registration, sound off, duplicate clicks, quiet hours and failed submission. A manual test creates one Windows notification and zero inbox items. Normal reminders obey quiet hours.
3. **Android download.** Windows 2.2.7 points at build 10. Main at a2fec0d points at 11. Verify the latest published standard release and ensure Settings, QR and fallback agree. Old c02018b prefers Recovery and must not be restored unchanged. Exclude drafts, Recovery, invalid packages and unrelated destinations. Test no network. Never advertise an unpublished build. If native registration is needed, send the exact main.rs hook to #152.
4. **Android screensaver.** Recheck [#136](https://github.com/gaganaweerakoon/StudyFlow/pull/136) with idle, hold, button, failed native launch, paused break and lock-screen title privacy. No signing or distribution. Verify an available standard upgrade on a disposable profile. Keep Recovery migrations separate.
5. **Device evidence.** Follow tests/lan/VERIFY.md for #111 and #112. Measure 20 durable edits each way with normal polling on the exact pair, idle traffic, disconnect, revoke and re-pair. Mark any unavailable device step pending. Coordinate animation findings with #151. Do not close historical issues from browser evidence alone.

Run the [reliability checks](verification.md). Include a prioritized residual defect list. Escalate a reproducible data loss or unapproved write immediately on #149 with synthetic steps only.
