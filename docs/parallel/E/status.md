# Desktop integration • 14 December 2026

Reviewed main c5bb5ae9dcc08573d501d55e0201f8323758df53 against baseline e97693c. All six checkpoints open. Windows stays on the existing v1 store. Do not publish to Calendar, activate pilot routes or switch stores using cached profiles.

| Lane and latest review | Interfaces and integrated result | Build and test evidence | Gap and next check |
|---|---|---|---|
| A eac76d2 | D parity vector projected by E c5bb5ae, A10 JSON at 4aff9eb | frontend pass, 9 chart and domain tests, 600s/900s | A to check installed Android receipt and History parity |
| B 9a0f7b0 | Sessions 2fe99d2 used by 4aff9eb and 6bba65f. Repository 9b65fc2 and recovery staged separately | frontend pass, synthetic leave and SQL reopen pass | Need verified native owner handle, file barrier and complete inventory. No v1 adoption by email |
| C 6e9907d | b8ccc46 digest/validate and submit via 6bba65f | frontend pass, lost acknowledgement replay pass | emulator verifier grants no Pip/Calendar rights. Need enrollment, atomic cursor and route gates |
| D a5705bc | f19f5b7 applyStudy and dailyMinutes in 6bba65f, splitHours in c5bb5ae | frontend pass, 22 combined checks including synthetic publisher | mount publisher per verified generation, use same handle for enqueue and send. Preserve legacy queues. Native withdrawal absent |
| E c5bb5ae | scoped dispatcher, private Focus adapter, interval-backed charts | all three source checks passed | missing verified shell, gateway, live links and installed evidence. A11 review in progress |

## Changes and evidence

- [SF-E-001](https://github.com/gaganaweerakoon/StudyFlow/compare/9b65fc2...4aff9ebb23c773a4ed1bc2323ac971513c08973a) • [CI](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/49234582530)
- [SF-E-002](https://github.com/gaganaweerakoon/StudyFlow/compare/9a0f7b0...6bba65f9b0dbd300129e059e4abd8a9b657e9a36) • [CI](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/49235118569)
- [SF-E-003](https://github.com/gaganaweerakoon/StudyFlow/compare/6e9907d...c5bb5ae9dcc08573d501d55e0201f8323758df53) • [CI](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/49235398996)

All ARC-01/04/05, AI-01–06 and LEARN-01–06 remain open. LEARN-06 stays deferred. No production configuration, billing, public deployment or installer changes.

## SF-E-004 • checkpoints 1 and 6

Reviewed B 59a708f. Registered one native Boundary and integrated B session checks with the desktop workspace, history and usage writers, teardown and D publisher context. Synthetic 37/37, frontend build and tsc passed. Rust storage 9 passed, 1 ignored child fixture. Windows GNU cargo check --locked passed, 16 warnings. No verified entry point until enrollment, migration and per-owner Calendar vault are available. Existing v1 path stays separate.
B 4796963 offers device UI. C 253ad89 confirmed manual projection. Use prepareStudySync for further eligible commands.
B f77ae62 now requires an exact session-bound Calendar grant. Opening offline or with a stale grant leaves Calendar inactive.

[SF-E-004](https://github.com/gaganaweerakoon/StudyFlow/compare/0369de1...bd175e6eff255cc96bc9c2716fe599070a6b712f) — [source](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/49237648559) and [fixture](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/49237648685) passed. [Windows close/reopen](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/49237648520) failed after ordinary bootstrap. Investigating, retain release block.

SF-E-005 • A 25c48c3 reports JVM chart parity. B 5648bab device and backup panels gated to verified host, native restore pending. C 854e9ad reviewed, da25563 permission contract consumed with injected adapter, c51d6ef replica and LAN still disconnected. D c3717cd history hash route and persisted calendar zone wired. 98 passing combined tests, tsc and frontend pass. Inbox uses synthetic authority only pending trusted enrollment and arrival transport.

[SF-E-005](https://github.com/gaganaweerakoon/StudyFlow/compare/e2aa359...b72cc4194d144bd13159fc539901988995b3cda1) • 99 checks passed on final rebase. [Source CI](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/49238958938) and [Windows fixture](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/49238958861) pending at review. Latest B e2aa359 verified document interface, C 535a99a CNG and D 78fd802 slot validator require host integration.
SF-E-006 • Windows fixture selector corrected for the accessible excerpt label introduced in 8150451. 28 local checks and mounted build pass. Require a successful Windows run before clearing the blocker.
