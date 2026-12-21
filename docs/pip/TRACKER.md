# Pip development tracker

**Shared branch** · `work/pip-intelligence` · **Integration destination** · `main`

[Roadmap](ROADMAP.md) · [Contribution rules](../../AGENTS.md) · [Open work](https://github.com/gaganaweerakoon/StudyFlow/issues?q=is%3Aissue+is%3Aopen+in%3Atitle+Pip) · [Closed work](https://github.com/gaganaweerakoon/StudyFlow/issues?q=is%3Aissue+is%3Aclosed+in%3Atitle+Pip)

**Live tracking** — open each linked issue for its current State line, active claim, checks and latest handoff. This table is the dependency map and initial queue. It is deliberately stable so concurrent contributors do not overwrite one shared status file. Count completed issues only after verifying integration. No task was claimed at initialization.

| Issue | Work | Initial queue | Needs accepted work |
|---|---|---|---|
| [P00 · #77](https://github.com/gaganaweerakoon/StudyFlow/issues/77) | Map desktop paths and establish an offline regression baseline | Ready | – |
| [P01 · #78](https://github.com/gaganaweerakoon/StudyFlow/issues/78) | Specify shared turn, evidence and permission contracts | Ready | – |
| [P02 · #79](https://github.com/gaganaweerakoon/StudyFlow/issues/79) | Build multilingual retrieval and citation fixtures | Ready | – |
| [P03 · #80](https://github.com/gaganaweerakoon/StudyFlow/issues/80) | Define preference, assessment and recovery test cases | Ready | – |
| [P04 · #81](https://github.com/gaganaweerakoon/StudyFlow/issues/81) | Bind local turn policy and guard every dispatch | Blocked | P00 P01 |
| [P05 · #82](https://github.com/gaganaweerakoon/StudyFlow/issues/82) | Import selected pages with stable source references | Blocked | P01 P02 |
| [P06 · #83](https://github.com/gaganaweerakoon/StudyFlow/issues/83) | Rank permitted passages and handle missing evidence | Blocked | P04 P05 |
| [P07 · #84](https://github.com/gaganaweerakoon/StudyFlow/issues/84) | Unify evidence selection in Study Tools and chat | Blocked | P06 |
| [P08 · #85](https://github.com/gaganaweerakoon/StudyFlow/issues/85) | Add scoped learner preferences and context review | Blocked | P03 P04 |
| [P09 · #86](https://github.com/gaganaweerakoon/StudyFlow/issues/86) | Verify structured reaction-rate practice offline | Blocked | P03 P07 |
| [P10 · #87](https://github.com/gaganaweerakoon/StudyFlow/issues/87) | Persist approved outcomes and replay corrections safely | Blocked | P08 P09 |
| [P11 · #88](https://github.com/gaganaweerakoon/StudyFlow/issues/88) | Connect reviewed study actions and learning feedback | Blocked | P10 |
| [P12 · #89](https://github.com/gaganaweerakoon/StudyFlow/issues/89) | Evaluate optional multilingual search and OCR packs | Blocked | P07 |
| [P13 · #90](https://github.com/gaganaweerakoon/StudyFlow/issues/90) | Assess optional model assistance and export boundaries | Blocked | P08 P09 |
| [P14 · #91](https://github.com/gaganaweerakoon/StudyFlow/issues/91) | Verify integrated desktop behavior and prepare merge | Integration only | P11 P12 P13 |

## How to take work

1. Read [AGENTS.md](../../AGENTS.md), the [roadmap](ROADMAP.md) and the latest issue body and comments. Check open reservations across all issues. Start with the lowest-numbered Ready task that fits. Never assume a task is free from this table alone.
2. Post a claim with an anonymous, randomly generated session ID, UTC start and expiry, base SHA, exact paths and intended first check. A claim lasts two hours from the server timestamp. Re-read comments and branch head before editing. Earliest valid server timestamp wins a simultaneous claim, with lowest comment ID breaking ties. A later claimant stands down. These are procedural reservations, not atomic locks.
3. Update only the State line in the issue body after confirming ownership. Preserve all other edits. Check for concurrent changes before saving. If state and comments conflict, pause for coordinator resolution. Renew with a progress comment at least every 30 minutes, extending expiry two hours from that checkpoint. Include tested SHA, modified files, next step and any blocker.
4. If blocked, publish a handoff, name the dependency and release the reservation. After a lease expires, inspect commits and recent activity first. Request coordinator clearance before taking over abandoned work. A returning session must revalidate its claim.
5. Before every push, recheck the claim, fetch the latest branch tip and retest against incoming work. Use a normal fast-forward push or expected-SHA update. If rejected, integrate current work and retry only after verification. Never force. Two issues editing the same path require an explicit sequencing agreement recorded on both.
6. Move finished work to Review. The coordinator records the reviewed commit and changes state to Accepted or returns it for changes. Only the coordinator promotes dependent tasks to Ready. Keep all issues open through acceptance. Close as completed only after verification on main. Record any deliberately deferred scope separately.

## State meanings

| State | Who acts next |
|---|---|
| Ready | One contributor may claim. |
| In progress | Current valid claimant only. |
| Blocked | Resolve a prerequisite or conflict. Document what will unblock it. |
| Review | Coordinator checks scope, evidence and regressions. |
| Accepted | Included on the shared branch and available to dependent tasks. Still awaiting main. |
| Integration only | Coordinator handles the freeze, testing and merge. |
| Closed | Main contains verified work, or a separately documented decision retired the issue. |

## Comment formats

Use the following as short Markdown comments. Keep private data, tokens and local account details out of this public repository.

```text
CLAIM | Session <random ID> | UTC <start> to <expiry>
Base <SHA> | Files <exact paths> | First check <test>

CHECKPOINT | Session <ID> | Renewed until <UTC>
Commit <SHA or uncommitted> | Changed <paths> | Checks <results>
Blockers <issue links or none> | Next <specific action>

HANDOFF | Review / Blocked / Released | Session <ID>
Scope and outcome
Commits and files
Checks passed / failed / skipped with reasons
Decisions and interface changes
Dependencies and outstanding risks
Exact next action and reproduction command
Reservation released at <UTC>
```

Record cross-cutting decisions on the affected issues with links to the same decision record. Only the coordinator edits shared planning documents. A person opening a new session should be able to reconstruct all pending work from GitHub alone.
