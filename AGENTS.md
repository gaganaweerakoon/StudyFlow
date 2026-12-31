# StudyFlow after 2.3.0

[Board and integration contracts](docs/next/README.md) · [Coordinator #149](https://github.com/gaganaweerakoon/StudyFlow/issues/149) · [Verification](docs/next/verification.md)

| Assigned branch | Owner | Current brief |
|---|---|---|
| work/pip-intelligence | leosky-404 | [#150 · Pip activity, privacy and attachment behavior](docs/next/pip.md) |
| work/app-motion | pricklyDev | [#151 · Shared Pip chat and composer redesign](docs/next/motion.md) |
| work/pip-interface | weerakoonchetheka-dot | [#152 · Detached Pip, capture, single instance and Windows notifications](docs/next/window.md) |
| work/bug-fixes | chakablast812 | [#153 · Focus recovery, Pomodoro defaults, clock layout and sound](docs/next/bugs.md) |
| work/achievements | gaganaweerakoon (coordinator) | #149 · Achievements and integration |

These assignments supersede prior release briefs, handoffs and conflicting issue comments. Use a clean checkout of your assigned remote branch. Read the linked brief and current issue. Each owner independently designs, implements, refactors, tests and pushes their scope without routine approval. No sub-agents. Preserve existing work and user data.

1. Fetch origin, verify your branch and latest remote commits. Merge integration/next without force or reset. Never overwrite dirty work.
2. Follow scripts/next/ownership.mjs. Use tests/next/<lane>/ and docs/next/status/<lane>.md. For another owner's path, post a small input/output example on their issue and continue against a fixture. Coordinator handles shared dependencies and scope changes.
3. Use synthetic profiles and provider doubles. Preserve offline behavior, privacy, consent and backups. No real uploads, credentials, signing, installers or releases.
4. Commit with Refs #N. Check ownership against origin/integration/next, fetch before pushing and push only your assigned branch. Open or update one draft PR to integration/next. Record SHA, checks and remaining gaps on the issue. Mark ready when verified. Never merge your own PR.
5. Only the designated coordinator manages integration/next and promotion through review. No direct writes to main, repository settings or archive refs. Keep working independently through verification.
