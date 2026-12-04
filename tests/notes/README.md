# Notes acceptance fixtures

All test documents and workspaces here are synthetic. `pdfStudyNoteAcceptance.sinhala.pdf` is a one-page ReportLab fixture with an embedded Noto Sans Sinhala font (SIL OFL), used to verify that a known unreliable text layer is withheld rather than silently passed to the model. No private source pages, accounts or API keys are included.

The browser runners require the repository's locked Node dependencies, Playwright Core (or a `PIP_DRIVER` module path), and a compatible Chromium executable (or `PIP_CHROMIUM_PATH`). They use temporary local fixtures and intercept model traffic. PDF inspection is off by default; the synthetic recognition and consent tests do not enable real AI or workspace writes.

Run each browser scenario with `node --import tsx tests/notes/<runner>.cjs` so Node can load the TypeScript fixtures.

## Credential-free native storage contract

The **Native note storage contract** workflow uses a pinned Rust toolchain on
GitHub-hosted Ubuntu and Windows. It runs when relevant workflow, Cargo or
storage crate files change on `main`, and also supports manual runs. It
compiles and runs only the `studyflow-storage` crate against bundled SQLite.
Dependencies are resolved from `src-tauri/Cargo.lock` at compile time; the test
invocation uses Cargo offline mode. It does not start Tauri, a browser, a
local app server or a provider, and it builds no installer and publishes no
artifact. Each test uses its own temporary SQLite database; no account data,
OAuth or repository secrets are passed. On a private repository, GitHub's
workflow checkout still needs its ordinary read-only repository token. The
workflow does not retain it in Git configuration.

With a Rust toolchain and C compiler already installed, use this from the
repository root:

```sh
cargo +1.95.0 test --locked --manifest-path src-tauri/Cargo.toml -p studyflow-storage --no-run
cargo +1.95.0 test --offline --locked --manifest-path src-tauri/Cargo.toml -p studyflow-storage -- --test-threads=1
```

This covers the current SQLite revision compare-and-swap, exact Unicode note
round-trip after reopen, stale retry rejection, independent assistant documents,
and existing A04 interruption/restart tests. The embedded A04 crash child is
marked ignored for normal execution and is started by the parent test.
The new integration case contains only synthetic inline text, no external
document/font/dependency. Existing licensing and the lockfile are unchanged.

Before relying on this lane, approve the first relevant source push (or run it
manually if the workflow is already on the default branch) and confirm that
both job logs show the compiled integration test passing alongside the
existing storage suite. This is not proof of a PDF draft save, full Tauri
IPC or UI, cross-workspace lineage/fencing, or Rust/JS canonical digest parity;
those need their own native implementation and acceptance tests.

## Mounted reviewed note save (disposable-only)

`pdfReviewedNoteSaveAcceptance.html` mounts the **actual** AppProvider,
NotesView, local PDF inspector, and editable ReviewedPdfNoteDraft. Save is
reachable only when both a fixture workspace transport and an explicit Notes
test port are supplied, and only in a desktop-shaped non-demo mount. No
production App/desktop or browser construction supplies either port. The
fixture still uses the actual local PDF excerpt and explicit chapter
confirmation; only auth, general Pip, network stylesheet loading, and the
synthetic durability adapter are isolated. The browser driver rejects all
requests outside its loopback origin.

Run `PIP_DRIVER=/path/to/playwright-core PIP_CHROMIUM_PATH=/path/to/chromium node tests/notes/pdfReviewedNoteSaveAcceptance.cjs`.
The acceptance checks both gates, exact edited text (not the portable export
wrapper), whole workspace revision/digest admission, verified merge before
ACK, preservation of an unrelated held edit, no acknowledgment on scope
change, and corrupt proof, failed inspect, and lost ACK recovery without a
second insertion. A local mutation during an awaited ACK cannot publish a
receipt or enqueue a snapshot that clobbers the verified disk note. After an uncertain dispatch the original editor is locked
but retains the draft and can explicitly check the same receipt; no false
“Saved” is shown. Ordinary fixture writes queue through the same AppProvider
lane and remain fenced while waiting. Restore, whole-workspace replacement,
A04 and Google paths are not supplied or used in this fixture.

The injected adapter is **not** Tauri and survives only for the lifetime of
the fixture page. In particular, one cannot recover a pending native receipt
after leaving its editor scope/restart in this slice. The next Windows slice
still needs the scoped native boot/readhead/ordinary and exact IPC, actual
native close flush, a digest or equivalent exact snapshot codec agreement,
restore/migration/other writer admission, and a fresh readback after actual
Windows close/reopen. Do not enable production saving based on the mounted
Chromium fixture.

## Local PDF review ledger

The existing default-off local Notes preview has optional viewer-page ranges
at file selection and per-PDF refinement. Its ledger anchors each original
slot by exact bytes/source version once available, including rejected slots
and explicitly unknown totals. Keep the hard file, byte, page and text caps;
an invalid or capped later source, or explicit Stop after completed sources,
does not erase already reviewed text. A new file selection or range run
invalidates the prior excerpt and clipboard receipt. In-flight bytes from a
cancelled or replaced run are never included.

A selected readable page is included only from the same run and source
version. The unsaved draft can disclose which ranges were approved, but this
does not assign a chapter, verify semantic coverage, add metadata to edited
text, or perform any new workspace, provider or clipboard action. The
fixture-only provider retains its previous all-or-nothing staging path;
whole-page teaching review and literal transcription remain separate.

Run the deterministic local PDF tests (including a synthetic 69-page
worker fixture) and the actual Notes route in a loopback Vite harness with the same credential-free
practice described above:

    node --import tsx --test src/notes/pdfStudyNotePreviewAdapter.test.ts src/notes/pdfStudyPackExcerpt.test.ts src/notes/reviewedPdfNoteDraft.test.ts
    node tests/notes/pdfNotesRouteAcceptance.cjs

The route also exercises 375px/keyboard range selection, exact excerpt
handoff, retained earlier files after a later rejection or Stop, and an admitted
source next to a known-but-capped source. The ledger reports those pages
separately, and distinguishes attempted inspections from known viewer totals
all the way into the unsaved draft. The existing default-off and no-write
assertions remain. The source-checks workflow runs the same route test.


## Mixed study pages and current Notes chapter

In the opted-in local review, “Review teaching by text block” makes the
page a **partial page**. It shows exact nonblank extracted lines (not
AI classifications). Choose teaching/formula/worked answers explicitly;
mark unanswered exercises or unclear lines to keep them out. For a line
that still mixes text you want and text you cannot include, leave it out.
Caps are disclosed; no line is silently clipped. The excerpt, review,
copy, and unsaved draft all use the same selected blocks in viewer order.
Changing selections, retrying the same bytes, or moving to transcription
clears decisions. Literal transcription still requires reviewing full
extracted pages, including questions.

The unsaved editor can suggest your existing Notes chapter only if the
whole live subject/unit/chapter path is valid and unambiguous. It neither
uses filenames nor creates new syllabus entries. The fields remain blank
until you click the suggestion, and you must confirm separately. A changed
Notes scope revokes the draft; nothing is saved or assigned by these steps.

The same source CI gate exercises exact Sinhala/formula/answer text,
withheld exercise/unclear content, duplicate filenames, same-byte retries,
375px keyboard review, and suggestion revocation on an ambiguous chapter.


## Offline structured study outline

“Review structured outline” is a separate option in the existing opt-in
local study review. Place approved whole pages or exact partial-page
blocks into Concepts, Formulas, or Worked examples, or leave them in
Unsorted. StudyFlow never labels them automatically and never summarizes,
translates, repeats or removes an approved piece. Each piece keeps its
physical PDF/page/block citation and stays in source order within a group.
Uninspected/unknown totals stay visible; “approved pieces used” is not a
claim that the source was covered completely.

Selecting new ranges, files, chapters, or approved content invalidates
the outline; choosing a group only rearranges exact excerpts and invalidates
any prior copy receipt. The existing literal study excerpt and full-page
transcription remain available. The outline can be explicitly copied or
opened in the same unsaved editor; the prior chapter suggestion/confirmation
still applies. No provider, network, write or release path is activated.

## Synthetic structured generation acceptance

Only the static `pdfNotesStructuredFixture.html` test mount explicitly
injects the synthetic typed port. Ordinary Notes, user settings and URL
parameters do not connect it. The opt-in review must explicitly start the
fixture after approving teaching. Up to 24 short approved pieces are
captured; opaque batch/chunk IDs, output language sentinel, and approved
text are the only request fields. Original source identifiers, filenames,
workspace/course/chapter context, and unapproved text remain local.

An example must be one complete approved piece categorized as Worked
examples. Setup, steps in order, and the conclusion must partition that
exact text. A similar number in another approved item cannot support the
example. Other kinds also reconcile to a whole approved piece; synthetic
headings do not become study content. This only demonstrates evidence
admission, not scientific correctness, quality of generic model prose or
readiness to connect a real provider. Tests cover withheld misleading
answers, independent earlier batch retention, narrow retry, late results
after cancellation, source-vs-result coverage and explicit review before
the same unsaved editor. Nothing is saved or assigned.

## Review before sending: authenticated synthetic localhost rehearsal

The separate `pdfNotesReviewedSendFixture.html` mount adds a deliberate
preview of one short approved PDF piece, the exact canonical JSON, current
source/withheld coverage, provider stub/model, and limits. Neither opening
the panel nor cancelling makes an HTTP request. Selection changes revoke
that panel. An explicit click starts one attempt; a retry needs fresh review.
Original PDFs, original source IDs, filenames, chapter, account and
workspace fields are not in the request body.

The test runner alone provisions an opaque HttpOnly synthetic session for
one fixture account and a separate CSRF value. A privileged mount bridge
issues confirmation only for independently known synthetic text and binds
the parsed digest, fixed stub model, exact serialized size and run/grant.
The same-origin route checks session, CSRF, matching digest and a one-use
ticket, then an existing reference lease encloses the intercepted stub.
The response is admitted through the same verified local draft and separate
chapter confirmation. The test host is not a production auth service or
an authorization mechanism for accepting client-reported consent; it is
single-process, loopback-only and has no SDK key, real provider or writes.
Revocation after dispatch discards the result without claiming to recall it.
