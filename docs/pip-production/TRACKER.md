# Production tracker

Markdown is the active issue fallback for work/pip-production. No new issue was confirmed. Earlier numbers refer to the prior integration. All implemented items await coordinator review. No issue is closed here.

| ID | Severity | Depends on | User impact and evidence | State |
|---|---|---|---|---|
| A | High | #92 | Baseline and frozen comparison, 38cddbe and 6435473, [results](BENCHMARKS.md) | Review |
| B | Critical | A | Temporary and reduced-context isolation, reviewed subject memory and expiry, 66ef6ed, 921b48a, 72045be | Review |
| C | High | B | Local follow-ups, scope, urgent tasks and evidence verification, 43edd8c, b9e9873, 72045be | Review |
| D | High | C | Cancellable streams and mobile composer, 921b48a and 5da4d8d, [checks](TEST-RESULTS.md) | Review |
| D1 | High | D | Phone navigation, Pip start screen, touch controls and compact filters. See [mobile checks](HANDOFF.md#phone-layout) | Review |
| D2 | Medium | D1 | Compact Pip controls and phone layouts for the dashboard, timer, planner, study libraries, lab, analytics, achievements and settings. [Mobile verification](HANDOFF.md#phone-layout) | Review |
| D3 | Medium | D2 | Flexible mobile calendar, compact duration labels, illustrated headers, phone dialogs and search. Verify with synthetic profiles in both themes | Review |
| D4 | Medium | D3 | Phone subject and chapter navigation, note tools, flashcard review, timed tests and calendar block editing. Check synthetic changes after reload | Review |
| E | High | D | Device restart, backup rotation, low disk, WebView and credential lifecycle on disposable Windows profiles | Release gate open |
| F | Critical | B | Interrupted or partial material saves, appointment conflicts, reviewed practice corrections and erasure, 75f23f6 and 5e27e35 | Review |
| G | High | C,D | Live availability, bilingual tutoring, source fidelity and independent scoring. Two red synthetic runs | Release gate open |
| H | High | F | Unify outstanding legacy changes and natural bulk planning under exact receipts. Verify replay and stale previews across restart | Open |
| I | Medium | C | Recheck long-query recall, inspect charts and scanned formulas manually. Keep semantic and OCR experiments off | Open |
| J | Medium | B | Compare conflicting free-form rules, review stale orphan fields after subject removal and archived profile restore | Open |
| K | Medium | D | Repeat reload, memory and first response profiling on a representative laptop with distinct pages | Open |

See [handoff](HANDOFF.md) for reproduction and acceptance steps. Integration, publication and branch retirement remain separate decisions.
