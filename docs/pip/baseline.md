# Pip offline baseline · P00

Inspected b87f32766db775c419d12ef01d3b403ceaad23dd on work/pip-intelligence.
The observations below describe this revision. Update the characterization tests
when the intended behavior changes in #83 and #84.

## Build and reproduction

src-tauri/tauri.offline.conf.json runs build:offline and loads ../dist.
vite.offline.config.ts sets the offline edition and auth adapter, builds
.studyflow-preview/index.offline.html → src/main.offline.tsx and renames the
built HTML to index.html. Paths below start in .studyflow-preview/src/assistant
unless otherwise indicated. Root src is a separate target.

From repository root with Node 24, use a clean disposable checkout.

```sh
npm ci --prefix .studyflow-preview --ignore-scripts --cache /tmp/cache --no-audit --no-fund
node --test tests/pip/baseline/baseline.test.mjs
node --test tests/pip/{baseline,evidence,scenarios}/*.test.mjs .studyflow-preview/src/assistant/intelligence/contracts/contracts.test.mjs
(cd .studyflow-preview && node --test dashboard.test.mjs)
```

Five baseline cases passed within 21 combined tests. All four dashboard tests
passed from their required working directory (two failed on relative paths at root).
The harness bundles actual TypeScript with the preview lockfile's esbuild.
Each run creates a disposable synthetic-baseline scope with fresh in-memory globals,
dummy fetch and Tauri channel. No real profile, key, provider or disk writer is used.

* **No hit.** learning/StudyTools.tsx addPages removes blanks after assigning labels.
  learning/lesson.ts rank counts distinct lowercase substring hits for up to 24
  tokens and clips 3,000 characters starting up to 400 before the first hit.
  For quasar against mass, time, length, force, the first three survive with zero
  scores. The test mirrors addPages' slice. A topic change reranks the display.
* **Late evidence.** AssistantContext.tsx:1937 calls commandSources.ts for
  permitted notes by explicit ID or syllabus. It spends 16,000 JS string units
  in input order on trimmed bodies then whole labeled PDF pages, stopping the
  page loop on overflow. A 16,001-character body hides the force rule on PDF
  page 2, leaving a partial note with zero pages. At 17,000 it fits, retaining
  numbering across a blank. Independent page ranking finds the rule.
* **Identity.** boundTask.ts validateBoundTaskRecord resolves ID then checks
  expected subject and live permissions. Two Review tasks due 2026-09-01 in
  Physics and Chemistry yield only the Physics ID under the Physics expectation.
  Disabling workspace access rejects both. This is a read guard, not a save test.
* **Retry.** Both dummy transports return a first-event 503 then success.
  sendChat runs the supplied guard twice. A throwing guard prevents a third
  dispatch. Callers can omit the guard, so this does not establish local-only mode.

## Dispatch and recovery map

Line numbers refer to AssistantContext.tsx. Separate source permission, outbound
consent and mutation approval when implementing #81.

| Entry | Selection and egress | Effects and recovery |
|---|---|---|
| send → runSend (1422) and commands | pipBoundary permittedSources and pipProjection filter workspace, notes, history and memory. Local cancel and Focus parsing precede provider work. confirmOnline (2022) is conditional. interpretTurn (2262) can dispatch before outbound review (3424). Main stream (3593) and malformed interactive repair (3745) are separate calls. | Failed attempts retain retry/edit paths (4231), regeneration rebuilds at 4358. Check attachments and current scope again. applyWorkspaceEdits (1190) handles selected changes. respondToMemoryProposal (5463) handles preference approval separately. |
| PDF note continuation and generated notes | Main stream has separate continuation guards and disables automatic retry. Check source identity and policy before each part. | Journal and save-pending logic (3874–4012) separate generated content from confirmed writes. retryWorkspaceSave (5935) checks account, workspace, epoch and request sequence before inspection or replay. Never infer success from streamed text. |
| Companion message (4463) | Projected policy, policy stamp and confirmOnline, then interpretation (4582) and reply (4714). | Thread retry/edit at 4805, suggestion acceptance at 4835. Outreach (5018) checks study access and Focus state, persists thread/workspace and can separately invoke pip_relay for phone delivery (src-tauri/src/companion.rs). |
| Dashboard and progress | Dashboard confirmation (5341) → fetchDashboardOverview (5370), native chat or browser overview. reviewProgress (5543) checks configuration and edition-specific study consent before 5591. | Treat returned overview and review text as display results. Rebuild from live records after changes. |
| Study Tools | Local offlineLesson or explicit preview → generateLesson (6398) → generateStructured (5604). Lesson branch checks online/provider state and rechecks before dispatch (5661), retry disabled. | Partial steps cached in sessionStorage without quote/source (learning/StudyTools.tsx:201). Reloaded steps lack evidence. Teaching settings are separate from approved memory. |
| Other generation and notes | generate (5389), non-lesson generateStructured (5644), generateText (5719) call chat with helper-specific readiness checks. restructureMarkdown (5744) branches to browser restructure (5810) or native chat (5868). | Helpers return drafts to callers. Check malformed output, cancellation and permission changes before rendering or saving. Configuration and cooldown checks alone do not establish consent. |

### Transport and persistence boundaries

* chatClient.ts fetchAssistantStatus probes /api/study-assistant/status in the
  browser. Browser chat sends JSON requests via POST to /api/study-assistant/chat
  (JSON body, NDJSON response). Overview uses /api/study-assistant/overview and
  note restructuring uses /api/notes/restructure. Sites chat can load
  studyAssistantProviders directly. Guard lazy loading and every retry.
* sendDesktopChat uses assistant_chat IPC and a Channel. Abort invokes
  cancel_assistant_chat by ID. src-tauri/src/main.rs:111–145 resolves the key,
  serializes active requests and races cancellation against studyflow_assistant::stream.
  src-tauri/assistant/src/lib.rs:204 posts to Gemini. A webview fetch block
  cannot prevent that request. sendChat retries once on a first error event
  with status 503 and delay ≤10 seconds unless disabled. A thrown HTTP error
  differs from a streamed event. Usage metering wraps attempts (386).
* ../desktop/storage.ts has separate revisioned workspace, assistant_usage and
  assistant_history documents through load_snapshot/save_snapshot. Ordinary
  pending writes and exact writes have different queues. Respect fencing after
  uncertain saves. Separate documents alone cannot provide atomic replay (#87).
  Preserve local Today and explicit Focus controls during dispatch changes.

### Platform coverage

The production offline browser fixture passed on Linux with synthetic Tauri IPC,
local Chromium and Playwright Core 1.55.0. Bun was unavailable. In a disposable
git archive of the inspected SHA, link the installed preview node_modules at the
archive root for Vite resolution and run the same build script via npm.

```sh
npm install --prefix /tmp/driver --cache /tmp/cache --no-audit --no-fund playwright-core@1.55.0
npm run build:offline
PIP_CHROMIUM=/usr/bin/chromium PIP_DRIVER=/tmp/driver/node_modules/playwright-core node offline/pip-learning.cjs
```

Cargo was unavailable. Native storage and assistant suites, Windows credential
resolution, real IPC cancellation, crash/restart, low disk and backup restoration
remain unverified. No live provider, phone relay or installer was exercised.
