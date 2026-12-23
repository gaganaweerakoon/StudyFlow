> Archived assignment plan. The temporary branches below were retired. Use `main` and `mobile` for current development and see [verification instructions](tests/lan/VERIFY.md).

# StudyFlow parallel completion plan

Run A, B and C concurrently in separate authorized sessions. Each agent owns one assignment below. Start from the current origin/integration/lan-ui, which contains the approved ZIP and merged sync and performance work. Read AGENTS.md, the assigned issues, their comments and related tests. Respect existing reservations. Check current implementation and evidence before changing code. Skip already verified work and preserve other contributors' changes.

Use available SOL sub-agents in parallel for independent implementation, testing and review. If unavailable, use available authorized workers or proceed yourself. Give each writer a separate worktree and exclusive paths. Only the account lead pushes its assignment branch. Fetch before pushing, preserve incoming changes and never force-push. Use synthetic test data. Work until every assigned criterion has evidence or a specific blocker. Continue independent work while waiting.

## A — Android UI and performance

Branch `qa3/android`. Own #113 through #123. Coordinate through #113.

- Split UI parity, rendering and lifecycle, storage and PDF testing across workers. Own Android presentation, onboarding, native UI, performance, local persistence, migrations, recovery and their focused tests.
- Treat previews/pip/pip.zip as the visual reference. Implement the UI in the installed app with real offline and paired operation. Preserve both onboarding choices, Small/Medium default/Large, stable clock and single-row presets, inset search and balanced medals. Exercise every changed screen, nested control, modal, theme, Back, rotation, keyboard, accessibility and relaunch. Supply before/after screenshots.
- Measure startup, navigation, memory, hidden timer activity, long lists, motion, typing, interrupted saves, PDF reuse, installed size and offline asset coverage. Investigate regressions in tests/mobile/perf/RESULTS.md. Give C reproducible baseline and candidate commands for #124. Own PhoneApp.tsx, storage.ts and shared Android UI entry points. Coordinate sync hooks with B.

## B — Windows and Android sync implementation

Branch `qa3/sync`. Own #97 through #110. Coordinate through #97.

- Run Windows, Android transport and protocol test work in parallel. Own Windows sync UI and services, shared protocol, sync journals, Android pairing and sync implementation, plus focused unit tests. Agree on interfaces before changing shared schemas. A owns the underlying Android storage and app shell. Send A exact adapter requirements.
- Verify independent offline work, identity, compatible upgrades, trust and revocation, two-way deltas, retry, conflict review, stale approvals, atomic saves, recovery, reminders, files, PDF annotations and explicit single-owner timer handoff. Cover Sinhala, timezone boundaries, overlapping sessions, reconnect, corruption and repeated no-op sync. Test for lost edits, duplication and unintended writes. Supply fixtures, protocol versions and exact SHAs to C. Fix defects C reproduces.

## C — CI, integration and independent verification

Branch `qa3/verification`. Own #95, #96, #111, #112 and #124. Coordinate through #112. Only C may update integration/lan-ui. Never merge into main.

- Start immediately on runner setup, performance baselines and end-to-end tests in parallel. Own workflows, combined test harnesses, benchmark reports and final evidence. Inspect android-companion.yml and studyflow-offline.yml. Use test-only GitHub Actions, Windows runners and accelerated Android emulators where available. Diagnose boot failures. Avoid release workflows, public endpoints, credentials in logs and unapproved paid services.
- Reproduce the complete issue matrices with the final installed apps. Exercise first pairing with populated workspaces, both directions, concurrent offline changes, review on either side, partial approval, interruption, restart, force-stop, permissions, network changes, backups, large files, focus ownership, pause, unpair and re-pair. Compare approved persisted records after restart and separately verify excluded and pending data. Record latency distribution, idle traffic and duplicates. Measure #124 across required device tiers. Distinguish browser, fixture, emulator and real LAN evidence. A simulated bridge cannot establish Windows–Android LAN acceptance.
- Review A and B commits as they arrive. Test exact tips together in an isolated checkout. Return failures to their owner with reproductions. Integrate only reviewed passing changes into integration/lan-ui as coordinator, respecting issue-specific restrictions on contributor merges. Never bypass protections. If permissions or explicit restrictions prevent integration, provide the tested candidate SHA and handoff instead. Rerun combined checks on the final integrated SHA. If another lead is still running, leave a precise checkpoint and resume from it when their tip arrives.

## Shared coordination and handoff

1. Post a short start comment on your coordination issue with role, branch, base SHA, reserved paths and dependencies. Check the other two coordination issues. For overlapping files agree on one writer via GitHub before editing. C owns root build configuration and manifests. Keep unrelated changes out.
2. Commit and push tested increments with issue references. Post each candidate SHA to your coordination issue and notify C on #112. Use references only, never automatic issue-closing keywords. Include commands, outcomes, failed cases and remaining work.
3. C records the final integrated SHA and run links. For each issue with all criteria independently supported on that revision, C posts the exact heading **Ready for supervisor review** followed by the checklist, evidence links, device versions, test commands, measurements and screenshots where relevant. Review parent goals last. For incomplete issues report the missing evidence, blocker and smallest next test. Never mark a blocked issue ready. Leave all closures to the supervisor.
4. C delivers a 30-row status report with remaining hardware checks. If device access is unavailable, provide reproducible steps and private test artifacts where permitted. Do not weaken tests, fabricate evidence or substitute browser results for native checks.

**Publication is frozen.** No public artifacts, release tags, main updates, updater changes for distribution, Sites deployment, installer delivery or release workflows. Do not close issues. Completion does not authorize publishing.
