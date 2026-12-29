# One release, four owners

[Integration board #149](https://github.com/gaganaweerakoon/StudyFlow/issues/149) · [Checks and handoff](verification.md) · [Branch archive](archive.md) · [Contributor rules](../../AGENTS.md)

**Release goal.** A student can open Pip from the desktop, review exactly what Pip can see, use a cited passage to plan work, approve selected changes once and reopen them safely. Navigation stays responsive with motion enabled or disabled. Reminders and the Android download work on an upgraded Windows installation.

| Account | Branch and copyable prompt | First deliverable | Completion evidence |
|---|---|---|---|
| leosky-404 | [work/pip-intelligence](pip.md) | Privacy and four routing regressions | [#150](https://github.com/gaganaweerakoon/StudyFlow/issues/150) · cold restart and mixed review |
| pricklyDev | [work/app-motion](motion.md) | Timing baseline and shared tokens | [#151](https://github.com/gaganaweerakoon/StudyFlow/issues/151) · motion and reduced-motion recordings |
| weerakoonchetheka-dot | [work/pip-interface](window.md) | Single-owner window bridge and composer hooks | [#152](https://github.com/gaganaweerakoon/StudyFlow/issues/152) · Windows capture and cancellation |
| chakablast812 | [work/bug-fixes](bugs.md) | Verify the isolated notification patch | [#153](https://github.com/gaganaweerakoon/StudyFlow/issues/153) · tested regressions and device matrix |

Each PRD starts with a prompt for a fresh agent session. Start all four from the assigned remote branches. Use issue numbers for live status. A branch and an issue assignment do not launch an agent session.

## How to integrate once

The base is main a2fec0d plus the shared Pip checkpoint ab257ee in **integration/next**. This staging branch contains unfinished work. The production branch retains its existing app code. The four work branches start from the same integration commit. Each owner can test with all four previous Pip modules immediately.

1. Each agent pushes only its branch and opens one PR targeting integration/next. Rehearse merges in disposable worktrees as early as possible. Cross-test Pip and the window before polishing.
2. The coordinator can merge independently reviewed PRs into integration/next as they pass. Prefer motion tokens and fixes first, then Pip behavior and the window. Use merge commits to retain branch ancestry. Pull accepted integration changes into dependent branches. Fix broken tests at their cause. Do not remove assertions to get a green build.
3. Freeze all four heads on #149. Record full SHAs, PRs and tests. Verify every accepted head is an ancestor of the candidate. Check changes since the last main revision. Run [all combined gates](verification.md) on the same revision. Any correction requires a new recorded revision and affected retests.
4. One coordinator PR from integration/next to main. No independent feature releases. The owner or designated coordinator reviews the exact combined diff, checks rollback and merges only when gates pass. Recheck the resulting main revision. Versioning, packaging, signing and publication are separate owner decisions.
5. If integration fails, leave main stable, return the defect to its owner and continue the other work. Revert a faulty integration via a reviewed revert commit. Preserve newer workspaces, verify backups on a disposable copy and avoid a destructive downgrade.

## Cross-owner decisions

- Pip owns the controller, permission checks, context review content, saved state and outbound transport. The window owner owns AssistantChat.tsx, floating UI and the native capture path. Pip supplies a self-contained context component and any exported controller additions on #150. The window owner mounts that component once in the main chat. Use a test double until the export is available. No parallel controller or database.
- The window sends user intent to the main controller. Return only a filtered display projection with session identity and monotonic sequence. Exclude hidden material and stale results. Image-only questions use the same attachment and consent path. Pip owns request construction. The window owner handles native image formatting and the composer.
- Motion owns the app shell and motion styles. Other owners consume the tokens in their own surfaces. Android motion uses the existing stylesheet entry points. Reliability owns PhoneApp.tsx, timer behavior and Android storage. Keep motion independent of save or timer completion.
- The coordinator owns changes outside the file map, including release settings and workflows. Use a small interface request on #149 if a new path is essential. Avoid waiting on routine product decisions.

Existing Android and LAN issues are a regression inventory. Additional Recovery alarms, the separate notification inbox, ChatGPT relay, general grading, OCR packs and differential installers remain outside this cycle. Use the [archive](archive.md) to retrieve previous work without reopening superseded branches.
