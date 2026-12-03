# Notes acceptance fixtures

All test documents and workspaces here are synthetic. `pdfStudyNoteAcceptance.sinhala.pdf` is a one-page ReportLab fixture with an embedded Noto Sans Sinhala font (SIL OFL), used to verify that a known unreliable text layer is withheld rather than silently passed to the model. No private source pages, accounts or API keys are included.

The browser runners require the repository's locked Node dependencies, Playwright Core (or a `PIP_DRIVER` module path), and a compatible Chromium executable (or `PIP_CHROMIUM_PATH`). They use temporary local fixtures and intercept model traffic. PDF inspection is off by default; the synthetic recognition and consent tests do not enable real AI or workspace writes.

Run each browser scenario with `node --import tsx tests/notes/<runner>.cjs` so Node can load the TypeScript fixtures.
