# Integration handoff

Review work/pip-production against main at cd651b0. The active desktop path includes the phone layout described below. Use the PR head and matching Windows run as the exact revision record. The [tracker](TRACKER.md) is the open work list. [Audit](AUDIT.md), [architecture](ARCHITECTURE.md), [roadmap](ROADMAP.md), [results](TEST-RESULTS.md), [comparison](BENCHMARKS.md) and [release gates](RELEASE-READINESS.md) describe scope.

## Smoke test with a disposable profile

1. Create two subjects, tasks in different states, a completed session, one text-layer PDF and a note. Leave the provider unset. Ask about open tasks in a subject, then only completed ones. Check IDs and links. Ask what to study today and compare progress. Exclude task access and repeat.
2. Ask Pip to remember a subject explanation preference for two hours. Inspect the previous and new values. Reload and request another language once. With a synthetic transport inspect outgoing fields. Repeat in temporary chat. Verify no saved field, history or tool. Forget the preference and check the reopened database.
3. Ask about the textbook. Open it in the review, pin a page, inspect original text and use a follow-up. Replace its text without changing the displayed date. Verify a stale passage cannot stand in for the new source. Check unsupported queries and a blank scan manually.
4. In Study Tools build a short offline lesson. Preview the selected material, cancel once, then confirm. Inspect the receipt and reopen. Preview a five-day plan, occupy one proposed time elsewhere and repeat. Completed sessions must remain unchanged.
5. In Review & plan expand reaction rates. For 0.80 to 0.20 mol/L in four seconds, enter 0.15 for both rates. Expect 1/2 and a coefficient explanation. Try 0.075 for the second value. Hinted work remains assisted. Save, restart, dispute, erase, inspect history and verify unaffected data.
6. Exercise online paths only with separate synthetic test access. Do not interpret a text response as proof of a mutation. Review the release gates before integration.

## Recovery and ownership

No migration or signing changes. Before any device trial make a verified independent copy. On an uncertain save stop editing, reopen, compare revision, receipt and records, and avoid blind resubmission. Keep the original and newer snapshots separately. Test restoration on a disposable copy. An older client can discard newer fields on save. If integration later regresses, stop distribution and prepare a reviewed revert of the integration on a separate branch. Do not roll back student data automatically.

Coordinator review is pending. Keep implementation items open. No merge or publication until separate authorization and successful device, privacy and quality checks.

## Phone layout

At 600 CSS pixels or less, use the bottom tabs for Home, Tasks, Pip and Focus. More opens search and the remaining destinations. The plus button in Pip opens study tools and source review. The header menu contains workspace controls and the companion inbox. Pip quick actions use 48-pixel rows. Home separates Today from Progress and links to the timer, open tasks and planner. On a phone the planner opens in Day mode unless a calendar link specifies another mode. Tasks, Goals and learning libraries expand filter controls on demand. Settings uses a category picker. Ask Pip opens the chat page when the floating window is unavailable.

Run the [production browser fixture](TEST-RESULTS.md) with a disposable profile. It checks the phone start screen and touch targets at 320, 360, 390 and 418 pixels wide, then exercises local study actions, chat history, all main destinations, filters, the whiteboard and the settings picker. Check a real phone separately for virtual keyboard behavior, safe areas and screen reader navigation. The browser demo uses sample data and local storage. Native backup, credentials and live provider behavior require separate verification.
