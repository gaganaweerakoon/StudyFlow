# StudyFlow implementation instructions

[Next release board](docs/next/README.md) · [Coordinator issue #149](https://github.com/gaganaweerakoon/StudyFlow/issues/149) · [Verification](docs/next/verification.md)

## Choose your assignment before editing

Use your assigned branch in an isolated checkout. Read its linked PRD, startup prompt and issue including the latest handoff. Each owner is pre-authorized for their paths through implementation, tests and review. Routine technical choices belong to that owner. This stage supersedes the shared Pip queue, old reservations in #137–148, THREE-AGENTS.md and prior handoff instructions. Retain their acceptance examples and test evidence.

| Branch | Sole implementation owner | Assignment |
|---|---|---|
| work/pip-intelligence | leosky-404 | [#150 · Pip behavior and privacy](docs/next/pip.md) |
| work/app-motion | pricklyDev | [#151 · Desktop and Android motion](docs/next/motion.md) |
| work/pip-interface | weerakoonchetheka-dot | [#152 · Pip interface, window and capture](docs/next/window.md) |
| work/bug-fixes | chakablast812 | [#153 · Reliability and current bugs](docs/next/bugs.md) |

Only the repository owner and the designated integration coordinator acting for the owner can push or merge to main and integration/next. Access to the owner's credentials does not confer the coordinator role. All other sessions are contributors. Never push to another branch, change repository settings or merge your own PR. Do not release, sign, use production credentials or run installer workflows. Windows installers remain manual and require an explicit owner request.

## Work independently

1. Fetch the assigned tip and integration/next. Check the diff and GitHub issue. Never overwrite a dirty checkout. Resume from the latest checkpoint. Open one draft PR to integration/next after your first meaningful change.
2. Follow the [file map](scripts/next/ownership.mjs). Keep the test and evidence for each change with its owner. For cross-owner work post a narrow request on the receiving issue with expected inputs, outputs, failure cases and a fixture. Continue on independent work. The receiving owner edits the file. Only the coordinator can extend the map.
3. Test with disposable synthetic profiles and local provider doubles. Preserve offline behavior, consent, explicit review, data, backup compatibility and existing tests. No live personal data, uploads, paid services or automated approval.
4. Check your diff with the ownership command in the verification guide. Commit each tested change separately with Refs #N. Push your branch normally after each completed change. Fetch before pushing and integrate any new work without force, reset or discarded changes. No direct writes to main, release tags or archive refs.
5. Keep a rolling handoff in docs/next/status on your branch. Record the exact pushed SHA and checks on your issue after each push, before interruption and at least every 30 minutes while active. Leave the issue open and mark the PR ready once acceptance passes. If blocked, document the reproduction, owner and next independent task. Continue until done or every remaining item has a concrete blocker.
6. During a coordinator freeze on #149, stop pushes after the handoff. Resume only for an assigned correction. The coordinator reviews the combined revision, verifies main after promotion and closes accepted issues.
