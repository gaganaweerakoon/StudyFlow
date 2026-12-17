# Local Today for Pip

Base `offline-windows` at `c596fe6078026fe76c5d661b6a586425209ee9f1`. This module works independently. The regular app imports none of it. Astra must add the apply step to the disposable offline build.

## Build and check

Use a fresh disposable checkout of the feature commit. From its root with Node 24, Bun and Bash, run the following once.

```sh
bun install --frozen-lockfile
export STUDYFLOW_DISPOSABLE=1
node offline/prepare.mjs
node offline/features/today/apply.mjs
node offline/pip-check.mjs
node --import tsx --test offline/features/today/today.test.mjs
npm run build
```

For PowerShell, set `$env:STUDYFLOW_DISPOSABLE = '1'` in that disposable build session. The tests import the installed TypeScript so they exercise what Vite bundles. The optional production smoke test uses Playwright and Chromium supplied by the runner. It starts and closes Vite preview on loopback. Set `CHROMIUM_PATH` if Chromium is outside Playwright's browser cache.

```sh
node offline/features/today/browser.cjs
```

The browser test supplies synthetic snapshots and a Tauri IPC mock with both an empty and a populated provider list. It exercises the built app, retention of an existing chat, both Pip tabs, the Workspace toggle, time changes and an intercepted link click. It checks that no assistant request or unintended external browser request occurs. It cannot validate the Windows WebView, OS link handling, credential vault or actual SQLite writes.

## Insertion points for Astra

The installer checks the root, disposable flag, offline product name and generated Import component. It validates all anchors for uniqueness and reads the source templates before writing. A second application fails. Discard the prepared copy after testing. No dependencies or build scripts change.

| Prepared path under src/assistant | Anchors and additions |
| --- | --- |
| AssistantContext.tsx | Import the matcher after resolveCompanionFocus. Add transient Today state after the pipTab hook and expose it after setPipTab in the controller result. |
| AssistantContext.tsx | Immediately after the typed variable in runSend and sendCompanionMessage, return local matches before attachment handling, provider checks, intent classification, chat writes or dispatch. An ordinary send closes the panel. |
| AssistantChat.tsx | Import the matcher and panel after localDay. Add Today at the start of pip-mode-strip, outside the tab list. Render the panel before the Companion / Study Chats conditional. Add the local exception beside the isLocalCommand send guard. |
| CompanionInbox.tsx | Import the matcher after useAssistant and allow local matches through the availability condition on the submit button. |
| today/ | New today.ts, TodayPanel.tsx and today.css copied from this directory. The panel imports its own CSS. |

Keep both early returns ahead of any provider call or outbound preview. If another feature also inserts code at those anchors, check the generated order and rerun the browser test after combining. Today neither emits nor handles recovery events. It makes no planner, focus, completion or history writes. The only state it changes is its open view and a submitted local draft. Clicking Today preserves drafts and attachments. Local answers stay out of later provider history. Paused Workspace access or dismissed required channels show guidance.

## Reading the result

- Today and “What should I study now?” show the current session or the next one. “What’s next?” shows the next start alongside any current session. “What’s left today?” expands remaining slots and unfinished linked recording tasks. Queries are matched as whole phrases. Other prompts keep existing routing.
- Pip's timezone sets the date and clock, with Asia/Colombo as fallback. The panel refreshes at minute boundaries and on window focus. Planner rows come from readAgendaDateSessions and plannedBlocksForDay. Study windows are clipped to 05:00–21:30. Free time lasts until 23:00, then one sleep interval runs through 05:00. Rows are never rewritten.
- Planner has no dedicated live or recording type. Live priority uses the word “live” in the title or a live-class marker at the start of a notes line. Replay, recording and catch-up titles take precedence over that marker. Unlabelled classes may need explicit titles. Chapter and unit labels come from task descriptions or session notes.
- Planned counts include completed and missed slots. Only upcoming-status slots still in progress or ahead can be recommended. A done linked task removes its slot from recommendations. Focus minutes use saved history, deduplicated by ID, with focusCredits for zoned interval splits and breaks. Legacy logs keep their recorded day. A running timer or planner completion adds no minutes.
- Incomplete recordings count distinct unfinished linked tasks in today's slots with recording cues or a saved resource. They can outlast their slot. The count says nothing about playback progress or unscheduled backlog. An open day means no eligible planned study today.
- Only a unique, same-subject linkedTaskId on a one-off session can supply a recording. Use a task description line such as `Recording: https://example.test/lesson`, `Resource: https://example.test/lesson` or a standalone HTTPS URL. Explicit recording labels take priority. Missing, ambiguous, non-HTTPS and credential-bearing links are unavailable. A normal user-activated link shows its hostname and uses a separate browsing context with noopener and noreferrer. No availability request is made.

## Manual demo

1. Use a synthetic workspace and leave Gemini unconfigured. In Pip, set the timezone in AI & Usage. Open Today during an empty day and check the open-day message.
2. Place an unfinished recording task with the example resource in today's planner using the task placement action. Overlap it with a shorter “Live class” during study hours. Keep a later review slot.
3. In Study Chats ask “What should I study now?” during the overlap. Check the live class first. Ask “What’s next?” in Companion and check the later start. Ask “What’s left today?” to expand the remaining work.
4. At the class end, check the recording, subject and times. Only activate the example link in a test environment. Remove the saved URL and verify the unavailable label. Mark the task done manually and confirm it drops out without gaining focus minutes.
5. Check 21:30, 23:00, 04:59 and 05:00. Reopen the saved chat and planner to confirm their contents remain intact.
