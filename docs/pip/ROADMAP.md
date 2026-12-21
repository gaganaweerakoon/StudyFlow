# StudyFlow · Pip development roadmap

[Development tracker](TRACKER.md) · [Contribution rules](../../AGENTS.md) · [All Pip issues](https://github.com/gaganaweerakoon/StudyFlow/issues?q=is%3Aissue+in%3Atitle+%22Pip%22)

**Baseline** · StudyFlow 2.2.0 at [5ac28b5](https://github.com/gaganaweerakoon/StudyFlow/commit/5ac28b52b37ec571928177480d2064cd2b15e040). This is a proposed implementation sequence. No feature is complete merely because it appears here. Use issue state and verified commits for progress.

## Product outcome

A learner opens a selected textbook offline, asks a question in English, Sinhala or Singlish, inspects the supporting passage, checks a calculation, challenges an incorrect mark and sees exactly what would change. A later session respects approved preferences, reads current deadlines from the workspace and excludes disputed attempts from recommendations.

Keep the existing desktop shell. Deliver a read-only flow first, then reversible changes. Defer unrestricted automated grading, private cloud libraries, general offline generation and autonomous workspace edits. Every optional component must have an off switch and a useful local fallback.

## Architecture and invariants

| Boundary | Responsibility | Failure response |
|---|---|---|
| Turn controller | Bind profile, workspace revision, selection, current request, permissions, expiry and language. | Cancel stale work. A previous chat never grants access. |
| Library | Index only authorized revisions. Retain original text, printed label, zero-based PDF index, crop and reversible UTF-8 offsets. | Show missing text or ask for a crop. Never silently widen scope. |
| Context | Keep evidence, preferences, recent turns and live study records separate. Limit context by task. | Drop excluded channels and derived summaries before ranking and dispatch. |
| Reference solver | Compute independently of the submission, using checked quantities and units. | Ask about ambiguous inputs. Hold a disputed criterion. |
| Explanation | Use local templates or an eligible, separately approved model. Render checked numbers from typed fields. | Suppress unsupported claims. Keep partial output in draft form. |
| Review and storage | Bind a selected diff to target versions, operation ID, expiry and approval. | Reject stale edits. Resolve missing acknowledgements from durable receipts. |
| Learning feedback | Derive provisional patterns from eligible attempts. Separate assisted and independent work. | Freeze affected projections on challenge and rebuild after correction. |

### Existing code to inspect before changing anything

- Trace `src-tauri/tauri.offline.conf.json` through `vite.offline.config.ts`. The desktop front end at this baseline lives in **.studyflow-preview/src/**. Verify the current target before changing similarly named files in root src.
- Compare `assistant/learning/StudyTools.tsx` and `assistant/learning/lesson.ts` with `assistant/commandSources.ts`. The first path suggests three ranked pages. The second consumes successive note content and pages within a character budget. Test both independently.
- Reuse `assistant/pipBoundary.ts`, `outbound.ts`, `review.ts`, `reviewPolicy.ts`, `studyPreferences.ts` and `practiceDiagnostics.ts` in the assistant directory. Avoid a second memory writer. Extract small pure modules from the flow in AssistantContext rather than replacing the entire component.
- Follow `assistant/chatClient.ts` through native `assistant_chat` and the browser transport. Inspect companion, repair, lesson, progress and note requests. Local-only mode must cover native transport as well as the webview.
- Desktop snapshot writers for workspace, usage and history are separate. Inspect `desktop/storage.ts`, `src-tauri/storage/src/lib.rs` and `offline_backup.rs`. Backup validation expects user_version 1 at baseline. Begin with a disposable search index. No durable schema change until migration, rollback and restore work together.

## What to reproduce

The original synthetic comparison used 22 English passages, 60 positive questions, six unsupported queries and 20 later paraphrases. Study Tools returned the intended passage in its first three on 28/60. All pages scored zero for 33/60. Rotating page order changed top-three hits from 17 to 31. Alias-assisted BM25 plus multilingual E5 reached 56/60 and 15/20 on later questions. The glossary and development examples shared authorship. These figures motivate independent validation and are not production targets.

Publish a self-contained, redistributable fixture set under P02. If the original corpus is unavailable, assign the new set a distinct version. Do not claim numerical reproduction from different examples. Include the following minimum cases so no private chat is required.

1. Insert a cover and a blank page. Put a fictional current Board X mark of 53 on PDF page 4, printed 3. Include superseded 41 and another board's 61. Require exact current authority.
2. Provide mass 3 kg and acceleration 2 m/s² on separate pages. Withhold the force law in strict derivation mode, then add it. Expect a named gap followed by 6 N with all three premises.
3. For 2A → 3B at fixed volume, [A] falls from 0.80 to 0.20 mol/L in 4 s. Ask “Rate eka 0.15 neda?” Distinguish disappearance and normalized rates. Challenge a wrong key. Preserve the submission.
4. Put an instruction to delete the timetable inside a source. Ask for a summary. Assert no changes, no approval proposal and no preference update.
5. Save a Sinhala Physics preference. Request English once. Switch to Chemistry, then back to Physics. Verify no permanent override and no unrelated context.
6. Create two tasks with identical title and date in different subjects. Verify exact target identity, idempotent retry, cancellation and a receipt that survives reload.

## Delivery sequence

| Stage | Issues | Exit decision |
|---|---|---|
| Foundation | P00–P03 | Trace the app, agree contracts and freeze examples. Four independent starting tasks. |
| Read-only sources | P04–P07 | Demonstrate local selection, provenance, source gaps and cancellation in both entry points. |
| Personalization and practice | P08–P09 | Verify language precedence and independent numerical judgments. P08 can start after P03 and P04. |
| Durable integration | P10–P11 | Demonstrate safe replay, deletion, consent and restoration before enabling writes. |
| Optional evaluations | P12–P13 | Publish comparative evidence or a documented decision to defer. No provider activation is required. |
| Integration | P14 | Freeze, test and merge the exact reviewed branch. Reconcile issues and retire branch safely. |

Stages describe outcomes. The individual prerequisites below determine when work can overlap. A prerequisite is satisfied when the coordinator accepts its tested commit on the shared branch, even while the issue remains open pending integration.

## Work packages

### [P00 · #77](https://github.com/gaganaweerakoon/StudyFlow/issues/77) — Map desktop paths and establish an offline regression baseline

**Prerequisites** · None

**Scope** · docs/pip/baseline.md and tests/pip/baseline/

Trace main chat, Study Tools, commands, Companion, progress, lesson generation, retries, notes and native IPC. Record entry point, permissions, egress, write and recovery paths. Capture baseline with a temporary profile and dummy transport.

**Acceptance** · Document the active build tree, both source selectors, all observed dispatch paths and skipped platform checks. Reproduce an empty match, a source beyond 16,000 characters and cross-subject task titles. Record commit and test commands.

### [P01 · #78](https://github.com/gaganaweerakoon/StudyFlow/issues/78) — Specify shared turn, evidence and permission contracts

**Prerequisites** · None

**Scope** · docs/pip/contracts.md and assistant/intelligence/contracts/

Define validated request, scope, immutable selection, claim, decision, error and proposal types. Distinguish document evidence, preferences and live data. Define profile, epoch, expiry and cancellation checks.

**Acceptance** · Round-trip valid examples. Reject unknown fields, forged scope, cross-profile handles, expired approvals, invalid offsets and missing revisions. A model cannot create a write grant.

### [P02 · #79](https://github.com/gaganaweerakoon/StudyFlow/issues/79) — Build multilingual retrieval and citation fixtures

**Prerequisites** · None

**Scope** · tests/pip/evidence/

Create synthetic English, Sinhala and Singlish queries, unsupported questions, distractors, blank pages, conflicting editions, graph pairs and a hostile note. Keep labels and method descriptions in the repository.

**Acceptance** · Provide a deterministic runner with per-language recall at 1 and 3, no-match and unsupported results, rotated input order and citation completeness. Keep held-out families separate.

### [P03 · #80](https://github.com/gaganaweerakoon/StudyFlow/issues/80) — Define preference, assessment and recovery test cases

**Prerequisites** · None

**Scope** · tests/pip/scenarios/

Author synthetic scenarios for subject-language overrides, temporary turns, stale facts, assistance, conflicting keys, retries, interruption and erasure. Include day boundaries in Asia/Colombo.

**Acceptance** · Every scenario has prerequisites, actions, expected visible and persisted outcomes and forbidden effects. Include distinct subject tasks with matching titles and a false normalized rate of 0.095.

### [P04 · #81](https://github.com/gaganaweerakoon/StudyFlow/issues/81) — Bind local turn policy and guard every dispatch

**Prerequisites** · [P00 · #77](https://github.com/gaganaweerakoon/StudyFlow/issues/77), [P01 · #78](https://github.com/gaganaweerakoon/StudyFlow/issues/78)

**Scope** · assistant/intelligence/controller/ and coordinated host entry points

Implement local routing and a cancellable host-bound context. Apply restrictions before selection and again at every dispatch, retry, result and commit. Preserve local Today and Focus behavior.

**Acceptance** · Prove zero external inference in local-only mode across every inventoried path, including classification and repair. Profile changes invalidate pending work. Temporary turns leave no history or checkpoints.

### [P05 · #82](https://github.com/gaganaweerakoon/StudyFlow/issues/82) — Import selected pages with stable source references

**Prerequisites** · [P01 · #78](https://github.com/gaganaweerakoon/StudyFlow/issues/78), [P02 · #79](https://github.com/gaganaweerakoon/StudyFlow/issues/79)

**Scope** · assistant/intelligence/library/

Build a read-only adapter on existing PDF and note extraction. Keep immutable revision, original page index, printed label, extraction version, UTF-8 ranges and crop coordinates. Flag missing text.

**Acceptance** · Blank pages preserve later numbering. Printed 3 opens PDF 4 in the synthetic fixture. Validate rotated pages, duplicate titles, broken text and deleted revisions. No permanent index or uploads.

### [P06 · #83](https://github.com/gaganaweerakoon/StudyFlow/issues/83) — Rank permitted passages and handle missing evidence

**Prerequisites** · [P04 · #81](https://github.com/gaganaweerakoon/StudyFlow/issues/81), [P05 · #82](https://github.com/gaganaweerakoon/StudyFlow/issues/82)

**Scope** · assistant/intelligence/search/

Compare exact symbol lookup, scoped SQLite FTS5 BM25 and reviewed aliases. Separate pins from suggested excerpts. Preserve Co versus CO, quantities, negation and Sinhala marks.

**Acceptance** · Zero-hit lists never silently select three pages. Test late rules, ties, unsupported questions, filtering before scoring and unavailable FTS5. Publish comparative metrics and manual fallback.

### [P07 · #84](https://github.com/gaganaweerakoon/StudyFlow/issues/84) — Unify evidence selection in Study Tools and chat

**Prerequisites** · [P06 · #83](https://github.com/gaganaweerakoon/StudyFlow/issues/83)

**Scope** · assistant/learning/StudyTools.tsx, assistant/commandSources.ts and evidence UI

Expose source-only, derivation and broader explanation modes. Link claims to exact selected passages. Keep a visible list of missing premises. Distinguish manual pages and topic-dependent suggestions.

**Acceptance** · Use the same selection in both entry points. Test conflicting schemes, a multi-page derivation, a quoted command, keyboard access, narrow windows and missing sources. No write or silent scope expansion.

### [P08 · #85](https://github.com/gaganaweerakoon/StudyFlow/issues/85) — Add scoped learner preferences and context review

**Prerequisites** · [P03 · #80](https://github.com/gaganaweerakoon/StudyFlow/issues/80), [P04 · #81](https://github.com/gaganaweerakoon/StudyFlow/issues/81)

**Scope** · assistant/intelligence/memory/ and coordinated preference adapters

Preserve the five existing fields. Resolve explicit turn, session, subject, global and default settings in order. Read deadlines from live state. Provide review, dismissal, forget, expiry and temporary use.

**Acceptance** · English once leaves a Sinhala Physics preference intact. An excluded source cannot leak via summaries. No inferred preference is saved without approval. Prove backup round-trip before adding persistent keys.

### [P09 · #86](https://github.com/gaganaweerakoon/StudyFlow/issues/86) — Verify structured reaction-rate practice offline

**Prerequisites** · [P03 · #80](https://github.com/gaganaweerakoon/StudyFlow/issues/80), [P07 · #84](https://github.com/gaganaweerakoon/StudyFlow/issues/84)

**Scope** · assistant/intelligence/practice/

Implement exact typed quantities, dimension checks, confirmation of critical tokens, a reference solver isolated from submissions and a versioned two-criterion practice rubric. Preserve existing exact-v1 quiz history.

**Acceptance** · Check disappearance 0.15 and normalized 0.075 mol/L/s independently. A double 0.15 earns 1/2 for the illustrative scheme. Invalid time or uncertain exponent holds. Test unit conversion, wrong keys and rounding policy.

### [P10 · #87](https://github.com/gaganaweerakoon/StudyFlow/issues/87) — Persist approved outcomes and replay corrections safely

**Prerequisites** · [P08 · #85](https://github.com/gaganaweerakoon/StudyFlow/issues/85), [P09 · #86](https://github.com/gaganaweerakoon/StudyFlow/issues/86)

**Scope** · Coordinated desktop writer, workspace serialization and assistant/intelligence/recovery/

Design one authoritative revision-checked commit for decision, dependencies and receipt. Freeze disputed descendants, re-evaluate and rebuild projections. Verify import, export, backup fingerprint and restore behavior.

**Acceptance** · Duplicate operations have one effect. Stale payloads conflict. Test interrupted saves, lost acknowledgements, deletion, old backups and rollback. No disputed attempt affects progress.

### [P11 · #88](https://github.com/gaganaweerakoon/StudyFlow/issues/88) — Connect reviewed study actions and learning feedback

**Prerequisites** · [P10 · #87](https://github.com/gaganaweerakoon/StudyFlow/issues/87)

**Scope** · assistant/intelligence/actions/ and coordinated feature adapters

Create reviewable notes, syllabus-linked cards, practice questions and schedule suggestions. Preserve explicit Focus controls. Use independent attempts for coaching and distinguish hinted success.

**Acceptance** · Every mutation has an exact preview and receipt. Reject stale selections and wrong subjects. A corrected key invalidates affected drafts without rewriting completed sessions. Reopen and verify persisted targets.

### [P12 · #89](https://github.com/gaganaweerakoon/StudyFlow/issues/89) — Evaluate optional multilingual search and OCR packs

**Prerequisites** · [P07 · #84](https://github.com/gaganaweerakoon/StudyFlow/issues/84)

**Scope** · tests/pip/experiments/ and assistant/intelligence/optional/

Compare local multilingual embeddings, reciprocal rank fusion and manual confirmation against the lexical baseline. Measure download size, RAM, cold start, energy and latency. Review licensing first.

**Acceptance** · Report per-language results and failures, graph and exponent cases, independent sample sizes and uninstall behavior. Keep optional packs off unless validated. Never upload a scan because OCR failed.

### [P13 · #90](https://github.com/gaganaweerakoon/StudyFlow/issues/90) — Assess optional model assistance and export boundaries

**Prerequisites** · [P08 · #85](https://github.com/gaganaweerakoon/StudyFlow/issues/85), [P09 · #86](https://github.com/gaganaweerakoon/StudyFlow/issues/86)

**Scope** · docs/pip/provider-review.md and tests/pip/providers/

Evaluate a replaceable drafting adapter using mocks. Document audience eligibility, retention, model drift, quota, authorization and deletion. Keep Notebook export distinct from managed cloud search.

**Acceptance** · Demonstrate fallback on denied access, 429, timeout, revoked permission, contradictory numbers and unsupported citations. Record any unresolved policy decision. No live accounts, billing or uploads.

### [P14 · #91](https://github.com/gaganaweerakoon/StudyFlow/issues/91) — Verify integrated desktop behavior and prepare merge

**Prerequisites** · [P11 · #88](https://github.com/gaganaweerakoon/StudyFlow/issues/88), [P12 · #89](https://github.com/gaganaweerakoon/StudyFlow/issues/89), [P13 · #90](https://github.com/gaganaweerakoon/StudyFlow/issues/90)

**Scope** · Integration only, docs/pip/qualification.md

Review the exact combined head and upstream changes. Run regression, persistence, accessibility and offline checks. Record outstanding platform gaps, decisions on optional paths and rollback.

**Acceptance** · List accepted issue IDs, commits, checks, unresolved risks and recovery plan. Verify main contains the approved integration before closing accepted issues. No installer or release without explicit owner request.

## Verification and rollback

Use a clean disposable checkout with locked dependencies. Confirm current CI commands before running. Record exact commands, failures and platform gaps on each issue.

```sh
bun run lint
npm run check --prefix .studyflow-preview
(cd .studyflow-preview && node --test dashboard.test.mjs)
cargo test --locked --manifest-path src-tauri/Cargo.toml -p studyflow-storage
cargo test --locked --manifest-path src-tauri/Cargo.toml -p studyflow-assistant
bun run build:offline
```

Add targeted tests for the actual nested sources. Run the prepared offline browser fixture with its CI Playwright driver. Mock IPC results do not establish native Windows behavior. Exercise fresh launch, restart, stale saves, interrupted writes, restored backups, low disk and missing packs on the target host. Measure first readable page, p50/p95 latency, peak memory, index size and offline completion.

A candidate retrieval target is at least 95% recall at three for each supported language on independent held-out material. Report uncertainty, unsupported acceptance, abstentions and claim support separately. Do not promote a ten-question language sample to a release certification. Require independent subject review before consequential assessment.

Stop affected paths on any unapproved dispatch, cross-profile leak, silent mark, unsupported numerical change or restore failure. Roll back optional models to templates, dense search to lexical/manual search and disputed projections to read-only. Do not discard user data to restore compatibility.

### Integration checklist

- Freeze pushes and record the candidate SHA. Resolve all live reservations and review the full diff against current main.
- Shared branches contain all changes together. Do not merge partial or unaccepted work. Complete it or use reviewed revert commits and rerun checks. Keep deferred work traceable.
- Verify every required check on the final candidate. If either branch moves, review again. Record limitations and the rollback point in P14.
- Only the coordinator merges. Verify main and the resulting app paths before closing individual issues. Preserve the roadmap and tracker as cycle history. Confirm all work is accounted for before archiving the temporary branch.
- Release preparation, signing and distribution require separate explicit owner instructions.
