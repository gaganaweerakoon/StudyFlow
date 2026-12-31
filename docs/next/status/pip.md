# Finish Pip intelligence, privacy and the four-agent integration

[Start here](../pip.md) · [Assigned issue #150](https://github.com/gaganaweerakoon/StudyFlow/issues/150) · [Team board](../README.md)

**Integration handoff · draft [#160](https://github.com/gaganaweerakoon/StudyFlow/pull/160)** · leosky-404 · `work/pip-intelligence` → `integration/next`

The [latest verification](#integration-checks) covers the post-2.3.0 assignment. The earlier checklist and checkpoints below preserve the prior release history.

## Historical implementation brief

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

## Desktop composer checkpoint

e99700f908d255905de7d5849ce26a6247b56b6c joins the provider, Settings and local adapters. The named WorkspaceContext export is ready for #152. Context opens the subject and topic selector, optional language, checkpoints, pinned evidence, confirmed review window, planner and last save. The controller displays transient results outside durable history. The writer stores only the selected changes and receipt. A local pending fingerprint supports interrupted verification.

- 1de3713 and tests/pip/context/privacy.test.mjs passed 6/6 on the assembled branch. A06, A07, A08, X01 and X02 cover sidebar purge, temporary disk equality, cancellation before classification, 503 retry, manual retry, embedded commands, revocation during staging and a profile round trip.
- tests/pip/context/workspace.test.mjs passed 1/1 with real AssistantChat, Settings and a separate test mount of the Context button. The test covers task disambiguation and immediate follow-up, canceled and approved language, synthetic 231-byte page citation, hint, worked answer, card two plus one review block, reload, receipt inspection and reviewed undo. Prior 60 minutes remain unchanged. IPC and durable snapshots are simulated, external requests blocked.
- e6586f0, 07b1c9e, 9cef930 and c4b85d0 add the fixed-volume template, shared assistance and remountable practice challenges. Practice, evidence, recovery and search passed 73/73. The synthetic page is labelled in textbook.mjs. The original page is missing from the referenced comment.
- 481feb0, 7959b00 and c3ace89 share current confirmed planner inputs, retire stale lessons and handle longer sequential recording queues. Focused scheduling passed 66/66. Linux locked Cargo tests passed 31 with one ignored subprocess helper.

The mounted test uses the requested button contract without changing AssistantChat. The next handoff covers image-only dispatch, window filtering, stale approvals and full combined checks. No native Windows or paired-device qualification here.

## Post-2.3.0 conversation work · #150

Branch work/pip-intelligence targets integration/next at c2418e4, the v2.3.0 tree. The optional sharing review uses the existing shadcn buttons and checkboxes in a native modal. Ordinary Send binds only the filtered payload. Image-only, continuation, additional legacy calls and workspace writes keep their consent gates. Toggle Review before sending in Settings, exclude memory, then press Escape. No stage or send should happen and the draft should return.

Focused Linux Chromium tests in tests/pip/context passed 11 cases across privacy, send and window with synthetic IPC. Desktop type checking and ownership tests passed. Locked Rust tests passed with one ignored helper. Integration requests posted to #152 and #149 for the separately owned surfaces. Roll back by reverting the matching commits together. No storage schema change.

### Activity and request recovery · draft #160

After dff9780, the controller publishes a bounded list of safe labels and statuses through activityFor(message.id) and failedAttempt.activity. Only real controller operations advance it. Preparing a proposal differs from executing an approved tool. No event body, reasoning, text, file bytes or activity log is persisted by this feature. #159 owns the new shared list renderer. Use the fields id, label and state (running, done, failed or stopped).

Synthetic desktop IPC reproduced failure, retry cancellation, duplicate Retry, 503 backoff, late completion after Stop and a partial stream. The HTTP client double split a UTF-8 response into bytes, checked retry authorization and cancelled during backoff. Focused checks passed, including both mounted workspace recovery cases. Next, mount the attachment controls and rehearse the UI integration.

### Connected and desktop contract · integration/next 05c66ca

Both editions export TurnActivity and SentAttachments from assistant/components/TurnDetails. #151 mounts them in the thread and retry tray. Pass assistant.activityFor(message.id) or item.activity as steps. The optional render prop takes the same ordered steps for ExecutionActivity. Pass the user message as message to SentAttachments. #152 should use the same controller and must not add file bodies to a detached history projection.

The controller resolves files by active message ID and position. In-session images use the processed copy. Text and Office files use inert extracted text. Native PDFs use the local PDF renderer. Downloads have fixed safe extensions. Privacy changes revoke the live preview. After restart only badges remain unless reattachment can be verified by fingerprint. We do not add file bytes to history, usage or backups.

Both mounted consumer checks passed using synthetic IPC and HTTP with blocked external networking. Covered image enlargement, downloaded file naming, inert text, revocation, same-name substitution, and desktop restart into a fresh chat followed by reopening the saved chat. The first restart test searched the new chat and was corrected to reopen the saved ID. Offline build and production Study Tools passed after building dist before running the harness. No native Windows qualification.

### Combined conversation handoff · #160 and #159

On work/pip-intelligence after 970f1e0, based on integration/next 05c66ca, the controller rejects stale sends and repeated retries. Cancelling restores the submitted composer only if it still belongs to this turn. Retry and inline edits retain the approved source exclusions. The connected endpoint needs a nonempty question for image-only requests, so the dialog shows the short default question. Desktop sends the image with an empty question. Both require explicit confirmation, exclude history and disable tools for this path.

To reproduce, opt in through Settings, attach an image, a text file and a PDF, then send a question. Expand Activity and open each file. Verify zoom, inert text and PDF navigation. Turn off file access while a preview is open. In another turn exclude attachments, simulate a 413 and press Retry twice. Only one new attempt should reach the transport, with no files or chat history.

- The disposable checkout with #159 e118236 exercised both actual chat mounts. All 14 browser cases passed, covering details, lifecycle, privacy, sending and the window contract. Both TypeScript checks and all 7 context boundary checks passed together. The old check for a provider badge now verifies internal routing and provider-neutral review and details.
- Run `node --test --test-concurrency=1 tests/next/pip/details.test.mjs` alongside the [verification guide](../verification.md). The test uses a small consumer on the isolated branch and switches to the actual thread with #159. The shared two-page PDF fixture is synthetic.
- The connected and offline builds, production Study Tools, 222 assistant and context checks, 6 ownership cases and offline source checks passed on Linux. Study Tools now uses “Preview online request” and “Send online”. The detached host and its matching selector belong to #152. No new persistence format, real provider traffic or Windows desktop qualification. Revert the #150 changes together with any dependent mounts if rollback is needed.

### Integration checks

The Node 24.22.3 suite passed 295/295 without skips. The locked Rust storage and assistant checks passed with one ignored subprocess helper. Both builds also passed with #159 e118236 and emitted the TurnDetails assets. Vite reports chunk size and dynamic import warnings. The current handoff SHA is recorded on #150 after push.

Two repeat checks improved the browser coverage. First, trying to add a file before React committed the new privacy setting correctly left the file out. The test now waits for the permission and exact attachment count. The isolated and integrated chat tests passed again. Second, clicking Stop on the older composer reproduced a second submission when the browser reused the button for Send. The controller now prevents the click default before aborting. The strengthened lifecycle test passed on this branch and with #159 at 60ea3e2, which has its own matching button guard. Both preserved the draft with four requests, no reopened review and no late output. Both production builds passed after this fix.

For integration, include #159 with #160 and verify the #152 detached host on Windows. This handoff covers the connected and desktop assistant modules. Native activation, capture and physical-device checks remain with the window and release owners.

After #151 updated the status strings in ef77598, both real thread tests and the physical Stop test passed again, 3/3.
