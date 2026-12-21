# Pip integration qualification · 21 December 2026

Candidate 9eca1bd1bd1547d452f1fe7aa472d23f44f26074 against 5ac28b52b37ec571928177480d2064cd2b15e040. Tree comparison after the temporary Windows job at cf7e1db found zero differences from the candidate. This record is documentation only.

## Accepted changes

| Issue | Commit | Coverage |
|---|---|---|
| #77 | fde3ae7 | Offline baseline |
| #78 | 9ad63d5 | Turn contracts |
| #79 | b574c40 | Multilingual fixtures |
| #80 | b87f327 | Recovery scenarios |
| #81 | a9b3403 | Dispatch and cancellation |
| #82 | 65d2179, bbfc197 | Page binding and crop tuple |
| #83 | ead6ea3 | Scoped search |
| #84 | 39af436 | Evidence review |
| #85 | 934fc9d | Preference resolution library |
| #86 | aa7957a | Typed practice rubric |
| #87 | 53f3b4a | Recovery and receipts |
| #88 | ce3fc99, 9eca1bd | Reviewed actions and UI |
| #89 | e02f8fa | Optional search and OCR evaluation |
| #90 | a7ec326 | Mock provider evaluation |

## Reproduction and results

Use Node 24, frozen Bun root dependencies and npm ci in .studyflow-preview. Supply fake-indexeddb 6.2.9 in the test environment for the account fixture. Set PIP_DRIVER to Playwright Core and PIP_CHROMIUM to an executable Chromium. The system launcher lacked its binary, so the successful runs used a separate headless Chromium.

```sh
bun run lint
npm run check --prefix .studyflow-preview
(cd .studyflow-preview && node --test dashboard.test.mjs)
node offline/prepare.mjs
node offline/pip-check.mjs
node --import tsx --test --test-concurrency=3 $(find tests src offline -name '*.test.*' | grep -v '^tests/pip/' | sort)
node --test --test-concurrency=1 tests/pip/*/*.test.mjs .studyflow-preview/src/assistant/intelligence/*/*.test.mjs
bun run build:offline
node offline/pip-learning.cjs
```

Both type checks, source boundaries, build and browser fixture passed. 829 root tests (including the separately exercised 136-test CI subset), 97 Pip tests and four dashboard tests passed with no skips. A second shell run verified the Create study materials heading through AI Assistant → Study Tools → Review & plan. The browser uses simulated IPC and synthetic data.

[Windows job](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/50804193563) at 560b36f passed the desktop build and locked release-mode Cargo tests for storage, assistant, local companion and offline features. 34 passed. The ignored storage crash helper is invoked in a subprocess by its parent test. No installer or release.

A local 20-navigation smoke sample with a reused browser context measured the assistant launcher becoming visible after navigation at 360/509 ms p50/p95. Opening the review heading through three clicks took 637/958 ms. Nearest-rank timings include browser automation. They do not measure Windows cold starts. Physical device memory, low-disk behavior, packaged WebView interaction and energy remain unmeasured.

## Boundaries and rollback

Keep optional dense retrieval, OCR packs and external drafting disabled. Unsupported translations produced false suggestions. OCR lost exponent and direction information. Provider tests use mocks. The language preference resolver is a scoped library without persistent cross-session learning. The exact reaction-rate rubric and recovery API do not expose a general grading UI. The action panel creates dated tasks and requires an existing linked deck for cards.

Before deployment, preserve a verified offline database backup. If regression occurs, stop distribution and revert the integration merge against its first parent on a reviewed branch. Retest against the baseline above. Retain the newer workspace separately. Verify any restore on a disposable copy before replacing data, since earlier clients may drop new recovery fields. Record the actual merge and archive on #91.
