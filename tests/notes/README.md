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
