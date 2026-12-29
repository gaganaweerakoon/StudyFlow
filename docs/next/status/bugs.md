# Resolve Windows notification, Android download and reliability defects

[Start here](../bugs.md) · [Assigned issue #153](https://github.com/gaganaweerakoon/StudyFlow/issues/153) · [Team board](../README.md)

**Ready for implementation** · chakablast812 · `work/bug-fixes` → `integration/next`

Initial integration commit 975cd92 includes Pip ab257ee. Follow [the verification guide](../verification.md). Record the pushed SHA on the issue and update this file with new evidence on each handoff.

- [ ] Validate the isolated notification changes from #131 without duplicating #134.
- [ ] Fix the stale standard Android download and QR, with a tested offline fallback.
- [ ] Recheck #136, #117, #123, #111 and #112. Reproduce current defects before changing sync or recovery.
- [ ] Run paired and restart checks with synthetic data, recording remaining device gaps.

A coordinator ported only the notification commits to a771ab3, 5ce9a03 and 8884f04. The resulting checkout passed 21 dashboard/reminder and 46 Android/LAN tests. Reuse the coordinator's draft PR for this branch. Native Windows revalidation and Android upgrade checks remain open.
