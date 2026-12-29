# Pip intelligence · #150

## Startup prompt

> Own work/pip-intelligence through review for #150. Read AGENTS.md, docs/next/README.md and this PRD. Take over the previous four Pip workstreams at ab257ee. Read #137–148 and their latest comments, especially the post-acceptance findings on #145–147. Reproduce failures first, fix them in focused commits and finish A3. Use synthetic data and local spies. Coordinate the chat component mount with #152. Work through all independent checks, push only this branch and open a PR to integration/next. Report exact evidence and remaining native gaps. Never merge or publish.

## Product requirements

A student should know why Pip selected a source, exclude it, and understand exactly what a proposed change will do. A saved result must survive restart. The previous 11 module acceptances are a baseline. This issue owns the remaining work including the expired #148 reservation.

1. **Context and permissions (#137, #141, #148).** Show reasons for using history, study records, notes, files and preferences. Provide subject-scoped review, expiry, replacement, forget and resume controls. Ship a context panel under intelligence/memory and document its export for #152. Keep AssistantSettings, AssistantContext, review logic, Study Tools, companion requests and outbound guards consistent. Temporary chat reads no saved preference or history and persists no draft, write or usage marker. Cancel before classification sends zero requests. Recheck revocation, revision, exclusion and profile before send, retry, final render and save.
2. **Changes and recovery (#138, #142, #145).** Resolve the exact live destination, clarify ambiguity and preview the selected rows. Rebind receipt lookup to a fresh authorized turn. Reproduce the [idle clock restart case](https://github.com/gaganaweerakoon/StudyFlow/issues/145#issuecomment-8150076834). Only establish absence with the same writer, identity, opening revision, unchanged idle state and no receipt. Keep genuine drift uncertain. Lost acknowledgements never create duplicates. Undo requires a fresh review of an eligible unchanged future block.
3. **Planner (#139, #143, #146).** Preserve both scheduling objectives, deficits, locks, recordings and provisional live returns. Keep Catch Up reachable. Escape in nested review closes only the child. Cancel retains the comparison and saves nothing. Changes on the phone invalidate stale previews. Replanning moves the existing session and never credits planned time.
4. **Tutor (#140, #144, #147).** Verify the [full 231-byte r7 example](https://github.com/gaganaweerakoon/StudyFlow/issues/147#issuecomment-8151095193), preserving exact source bytes and printed page. Support the verified fixed-volume definition, hold conflicting or ambiguous units and keep original submissions through challenge and correction. Resolve cancellation and source-only requests before draft or grade parsing. Avoid inferred grades or write permission.
5. **Full chat path.** Wire the action resolver, planner reader, tutor and selected batch review to production turns. Add mounted tests through the actual composer and Settings. Keep existing Focus controls and fallback routes intact. Run A06–08 and X01–07 with the original examples. Record any unavailable fixture explicitly.

| Input or event | Required result |
|---|---|
| Cancel the 2 cards | No draft and no write |
| Quote the 2 cards on this page | Source quotation only |
| Please quote the selected page on mol/L/s | Source quotation without grading |
| Practice for 1 hour 10 minutes | 70 minutes or a clarification |
| Select card two and one review block, approve, reopen and retry | One card and one block, one receipt, unchanged completed minutes |
| Revoke a page, switch profile twice or dispute before approval | Stale output disappears, no replay or write |

Run the [Pip checks](verification.md) and add tests for the cases above. Keep optional providers off. A passing mock cannot establish native Windows recovery.
