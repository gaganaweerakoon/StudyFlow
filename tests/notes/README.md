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
