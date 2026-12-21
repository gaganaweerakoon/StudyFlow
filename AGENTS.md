# StudyFlow contributor instructions

For each completed StudyFlow update, run the relevant checks, commit that update separately, and push the commit to GitHub before starting another update. Keep the Windows installer workflow manual and run it only when the user explicitly asks for an installer.

## Pip development cycle

Read [the development tracker](docs/pip/TRACKER.md) and [roadmap](docs/pip/ROADMAP.md) before editing. Use the versions on `work/pip-intelligence`. GitHub Issues carry current status, reservations, decisions and every handoff. Keep comments technical and omit personal names, private conversation history and credentials.

- Use one shared remote development branch, `work/pip-intelligence`. Only the designated integration coordinator may update or merge into `main`, close integrated issues or retire the branch. Default to contributor permissions unless the owner explicitly designates you as coordinator. Shared account permissions do not enforce this rule.
- Claim one ready issue using the tracker protocol. Confirm dependencies, current ownership and exact file scope. Hold no conflicting reservations. A blocked ticket is never self-authorizing.
- Work in an isolated checkout. Stage only your files. Fetch the remote tip before work and before pushing. Integrate incoming changes locally and repeat affected checks. Never force-push, reset shared history, discard another change or push an unrelated workspace snapshot. For API commits, use the current branch tree as base and its SHA as expected head. On conflict re-read and rebuild.
- Keep shared UI entry points, storage, migrations, configuration, dependency manifests, lockfiles and workflows under an explicit exclusive reservation. Stop on unexpected overlapping edits and report them in the issue.
- Reference the issue in commits using `Refs #N`. Avoid automatic closing keywords. Post a checkpoint after every push, before interruption and at least every 30 minutes while active. Leave work in Review with verification evidence. Do not close it yourself.
- Preserve offline use, existing data and review-before-write safeguards. Use disposable synthetic profiles. No live student data, external uploads, paid services, publication or installer jobs as part of this cycle without specific owner authorization.
- During integration freeze, finish the current handoff and stop pushing. The coordinator verifies the exact combined revision, merges accepted work, verifies main, closes only accepted issues and retires the temporary branch after confirming no unmerged work remains.
