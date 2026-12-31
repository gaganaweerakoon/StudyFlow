# What Pip will send

> **Historical installer fixture.** The current connected and desktop apps use explicit modules. Do not run the old source installer against either checkout. See [the current handoff](../../../docs/next/status/pip.md). Run `node --test tests/next/pip/*.test.mjs tests/pip/context/*.test.mjs` with the browser variables from [verification](../../../docs/next/verification.md) for the current send and review behavior.

Developer C · `pip/context` · base `offline-windows` at `c596fe6078026fe76c5d661b6a586425209ee9f1`.

## Install on a disposable copy

Run from the repository root with Node 24, Bun and Git. The first command tests the installer in a temporary Git archive. The remaining commands use a second disposable tree. Use a committed checkout containing this directory. These are Bash commands. On Windows set `$env:STUDYFLOW_DISPOSABLE="1"` in PowerShell before preparing and applying.

```bash
node --test offline/features/context/apply.test.mjs
tmp=$(mktemp -d)
git archive HEAD | tar -x -C "$tmp"
cd "$tmp"
export STUDYFLOW_DISPOSABLE=1
bun install --frozen-lockfile
node offline/prepare.mjs
node offline/features/context/apply.mjs
node offline/pip-check.mjs
bun run build
```

Apply once, after preparation. The script uses only Node built-ins. It checks the offline identifier and host, validates the edit anchors and refuses to replace existing module files. If an anchor fails, inspect the conflicting change and start with a clean disposable copy. Keep all generated files out of Git. Astra owns the shared workflow and installer.

## Integration map

Only the prepared frontend changes. The module templates install as `src/assistant/outbound.ts`, `review.ts` and `review.css`. The regular signed-in app has no imports of this feature.

| Prepared file and insertion point | Behavior |
| --- | --- |
| AssistantContext.tsx imports, TurnContextSelection, ChatMessage | Add the review API, retry switches and local or Gemini origin. No preview snapshot is persisted. |
| buildActivityDigest and refreshActivityStarters | Omit chat and note lists. Require a separate review of the activity digest for manual refresh. Preparation already removes automatic refresh. |
| generateAiChatTitle, shouldAutoTitle and completion block | Keep the existing local title. Remove the background provider call and its diagram snippet. |
| runSend, finishCommand and scope-clear reply | Preserve local command dispatch ahead of the online gate. Mark replies that used online interpretation. A local lookup after classification still counts as online. |
| explicitSourceId, selectedSources and targetChatId | Limit note sources and require native Gemini. Use the existing source picker, selected note or linked command sources. |
| allChannelIds through sentChannelsList | Wrap the existing task, calendar and practice projection in projectTurn. Call it before meaningInput using the user's question. Reuse the app's scope guards. Do not let model-generated routing text expand the projection. |
| meaningInput and interpretTurn | Assemble the bounded plan, reviewed question, chat excerpts, study data, memory, notes and files. Wait for explicit consent before sending anything. The optional classifier receives only the reviewed question plus its fixed instructions. |
| candidateTools, attachedImage, requestContext, clientContextParts and request | Project file fields once. Replace mixed prompt/context assembly with the reviewed snapshot and separately authorized instructions. Keep dynamic memory, titles and prior read details out of instructions. Review newly resolved note destinations, previous explanations and bound tasks separately. |
| sentMentions, streaming reply, commandLinks and retryFailedAttempt | Reflect selection in local receipts. Carry switches through retry, edit and regeneration via the existing turn context. Do not consume a failed item on canceled retry. |
| seriesDispatch, practiceDispatch, sendChat and repairInteractiveReply | Apply current-turn checks before dispatch and retry. Keep the existing series retry restriction. Repair gets the approved request with tools disabled. |
| reviewProgress | Review the selected progress metrics independently. Cancel produces no usage entry or request. |
| AssistantChat.tsx message header and context popover | Label new responses. Replace the approximate workspace dump with local and online guidance. Both Study Chat surfaces use the same native HTML dialog. |

## Privacy and interactions

- Cancel or Escape on the first preview makes zero provider requests. The normal composer retains its draft. Local commands such as `/tasks`, `/progress` and `/remember` bypass online interpretation. Other developers' local handlers should return before the native provider gate.
- The preview uses text nodes. Expand each category to inspect the actual projected values. Attachments show the original byte size, readable name, type and delivery method. The native provider sends the processed image, PDF bytes or extracted text. Names on binary attachments identify the selection locally.
- Only selected sources enter the notes category. The generic projection cannot add fallback notes, a notes catalog or preference rows. The app's note-excerpt and quoted source formats are split from the prompt. The user's own words remain part of the required question.
- Any exclusion also suppresses recent chat, which can quote omitted data, and disables workspace tools and classification. A bound action that cannot safely proceed requires its inputs or stops. Ordinary partial requests are read-only. Existing validators, receipt handling and write confirmations still apply. The disclosure dialog never approves a write.
- When interpretation identifies a different target, **Skip follow-up** stops further transmission. The earlier approved question has already gone to Gemini. The native engine emits action events for local handling. It has no provider function-response or automatic conversation-summary loop. Local write receipts and command results are omitted from recent history. Explicit `/summarize` uses the same gate. Diagram repair and automatic 503 retry reuse reviewed material. Manual Retry opens the preview again.
- Credentials stay in the existing native connection. The review code has no credential parameter. Common pasted credential patterns and Drive links are redacted. Arbitrary secrets in prose and binary files cannot be reliably recognized. Review personal text and files before sending.
- Companion, check-ins, Dashboard, non-chat study generation and Notes editing are separate flows. No new remote service, device integration, recovery event, schema, import, sleep, CSP or native production changes are required.

## Verification

From the prepared root after applying and building, run the following commands. The final command uses Python Playwright and a local Chromium executable. Set `CHROMIUM` to its path if needed. Omit `--native` for just the browser check. Rust and Cargo are needed for the native checks.

```bash
node --import tsx --test offline/features/context/context.test.mjs src/assistant/{replyHistory,turnPermissions,turnMeaning,regeneration,reviewPolicy,workspaceDiagnostics.regression,interactiveEngine,toolArguments,localCommands,pipPlanApproval,pipFocusStart,practiceDiagnostics,pdfNoteContinuation,conversationScope,boundTask,historyEdit}.test.ts
cargo test --locked --manifest-path src-tauri/Cargo.toml -p studyflow-assistant --lib
python offline/features/context/browser.py --native
```

The browser serves the built app over loopback and blocks external requests. The synthetic Tauri bridge captures only serialized chat requests. The native option creates a temporary Cargo integration test in the disposable tree, builds the actual Gemini POST bodies from those requests and never executes them. The test removes the temporary Rust file and synthetic data afterward.

On this base the installer test, offline checks, 90 Node tests, 3 native library tests, browser scenario and Rust check of 13 HTTP bodies passed. The production bundle built with the Bun lockfile. Vite reported large chunks and ineffective dynamic imports. For a TypeScript comparison, run `node_modules/.bin/tsc --noEmit` immediately before and after applying. Both runs returned 53 pre-existing errors with identical file names and diagnostics after removing source coordinates.

## Manual walkthrough for Astra

1. Open AI Assistant → Study Chats. Run `/tasks` without a key and look for **Local only**. Open `/progress` and verify that **Generate review** opens a separate consent dialog when configured.
2. In a synthetic workspace with Gemini configured, ask a question mentioning `#tasks #notes` and attach a text file. Expand the categories and inspect a selected note, relevant saved preference and prior conversation. Cancel and check the draft.
3. Reopen, deselect a category and check the history warning. Send only in a mock environment or with consent for a live call. Verify **Gemini online**. Retry a failed message and verify the same exclusions are initially selected.
4. Ask to create a note in an existing subject. If a separate target review appears, skip it and verify no second request. Repeat and permit the follow-up. Confirm the existing authorization and write-review behavior for the requested action.

The automated run used Linux Chromium, mocked IPC and native request construction. Windows WebView2, Windows Credential Manager, actual SQLite import and rollback, live Gemini, real PDF processing and cross-module integration remain release checks. Changes to the shared controller anchors, note-excerpt format, native request schema or future tool-result loops require rechecking this boundary.
