# Finish Pip intelligence, privacy and the four-agent integration

[Start here](../pip.md) · [Assigned issue #150](https://github.com/gaganaweerakoon/StudyFlow/issues/150) · [Team board](../README.md)

**Ready for implementation** · leosky-404 · `work/pip-intelligence` → `integration/next`

Initial integration commit 975cd92 includes Pip ab257ee. Follow [the verification guide](../verification.md). Record the pushed SHA on the issue and update this file with new evidence on each handoff.

- [ ] Take over #137–148 at ab257ee, including the expired A3 claim. Keep earlier acceptance evidence.
- [ ] Fix #145 restart ambiguity, #146 dialog Escape and #147 source and routing regressions with tests.
- [ ] Connect #148 to chat and settings with current evidence, consent, reviewed changes and receipts.
- [ ] Prove temporary isolation, cancellation, revocation and mixed card + block persistence after restart.

Start by reproducing the four routing failures. Baseline ab257ee passed 249 suite tests. No unpushed agent fix counts as delivered. Publish the context panel contract on #150 first so #152 can mount it.

## Local integration in progress · #156

Base 975cd925796168396db85a97f3f39ca2d49444b0, assigned tip 07fb1d2. Baseline on Node 24.22.3 and Chromium passed 249/249, no skips. Context mount contract posted on #150 and #152. The interface owner imports the named WorkspaceContext button once in AssistantChat. The provider owns its dialog.

- 581680b reproduces child Escape closing Study Tools and guards the parent cancel event. Scheduling 58/58 including retained comparison, zero writes and parent Escape.
- d051026 fixes all four #147 routing cases. Adapter 20/20 including 70 minutes, exact quotation and cancellation.
- 1097503 fixes #145 after reproducing r8 to r9 on the mounted writer. Actions 47/47. Only idle startup drift qualifies. Later edits, active timers, extra drift and lost receipts stay uncertain.
- cd70458 guards temporary Study Tools writes and quiz history. Mounted synthetic browser test passed.
- c974f94 closes the unpinned-page fallback and discards derived retry material. Controller and memory 44/44. The failing test included both KEEP and DROP before the fix.

These are focused checks with synthetic Linux IPC. Exact r7 text requested on #147. Remaining work includes the integrated composer, receipt lookup, settings, browser restart and combined Windows verification. Roll back in reverse order on a reviewed branch and preserve the newer database and backups separately.
