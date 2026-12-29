# Finish Pip intelligence, privacy and the four-agent integration

[Start here](../pip.md) · [Assigned issue #150](https://github.com/gaganaweerakoon/StudyFlow/issues/150) · [Team board](../README.md)

**Ready for implementation** · leosky-404 · `work/pip-intelligence` → `integration/next`

Initial integration commit 975cd92 includes Pip ab257ee. Follow [the verification guide](../verification.md). Record the pushed SHA on the issue and update this file with new evidence on each handoff.

- [ ] Take over #137–148 at ab257ee, including the expired A3 claim. Keep earlier acceptance evidence.
- [ ] Fix #145 restart ambiguity, #146 dialog Escape and #147 source and routing regressions with tests.
- [ ] Connect #148 to chat and settings with current evidence, consent, reviewed changes and receipts.
- [ ] Prove temporary isolation, cancellation, revocation and mixed card + block persistence after restart.

Start by reproducing the four routing failures. Baseline ab257ee passed 249 suite tests. No unpushed agent fix counts as delivered. Publish the context panel contract on #150 first so #152 can mount it.
