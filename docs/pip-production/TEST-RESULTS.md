# Verification record

Base cd651b0 and combined application tree 5da4d8d. The review PR carries exact head SHA and final workflow result to avoid a self-referential commit ID.

| Check | Base | Combined UI |
|---|---:|---:|
| Root TypeScript and active desktop TypeScript | Pass | Pass |
| Root Node suites | 829 | 829 |
| Desktop dashboard | 4 | 4 |
| Pip deterministic, synthetic and integration | 97 | 110 |
| Offline prepare, boundaries and production build | Pass | Pass |
| Built frontend in Chromium with disposable IPC | Pass | Pass |
| Extended shell | New | Pass |

No skipped or failed tests across the 943 combined Linux tests. The original 964 included 34 Windows tests. The [Windows checkpoint](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/50822113023/job/156847053186) passed 34 locked Rust tests across storage, assistant, local companion and the offline host. One crash helper is ignored as a standalone case and exercised by its parent. The separate live job failed. Check the latest branch verification before totaling across platforms.

- Built Chromium covered study generation and export, filtered PDF page, session checkpoint, graph controls, review pack and calendar receipts. The new shell exercised ordinary commands, narrow keyboard passage selection, an untrusted note, temporary exclusion, reviewed timed preference after reload, forgetting, an assisted 1/2 practice attempt, dispute and erasure. At 418 px, navigation and switching threads return to the composer with no saved provider.
- Existing SQLite tests exercise export, import, reopen, old snapshots, lost acknowledgements, stale and conflicting writes, rollback, restore errors and erasure. The memory round trip uses the existing local preference document. No production database was opened. Local browser storage emulates IPC and compare-and-swap. It cannot prove native runtime durability.
- New transport tests cover stopped IPC, one bounded initial retry, suppression after partial output and quotas, and untrusted gateway messages. Model simulation does not certify reasoning. Both live runs failed. See [measurements](BENCHMARKS.md).
- Vite reports existing dynamic import warnings. No installer, release, signing change or merge. Native WebView lifecycle, actual device interruption, high-DPI and assistive technology testing remain open.

## Reproduce from a clean checkout

Use Node 24, Bun with the frozen lockfile and npm ci in the desktop tree. Provide Chromium and Playwright Core. Keep test-only packages outside the repository in a parent directory visible to Node, including fake-indexeddb 6.2.9. The recorded Linux runs used Node 24.22.3, Bun 1.5.0 and Chromium 156.

```sh
bun install --frozen-lockfile
npm ci --prefix .studyflow-preview --no-audit --no-fund
export PIP_DRIVER="$(node -p "require.resolve('playwright-core')")"
export PIP_CHROMIUM="$(command -v chromium)"
bun run lint
npm run check --prefix .studyflow-preview
(cd .studyflow-preview && node --test dashboard.test.mjs)
node offline/prepare.mjs
node offline/pip-check.mjs
node --import tsx --test --test-concurrency=3 $(find tests src offline -name '*.test.*' | grep -v '^tests/pip/' | sort)
node --test --test-concurrency=1 tests/pip/*/*.test.mjs .studyflow-preview/src/assistant/intelligence/*/*.test.mjs
bun run build:offline
node offline/pip-learning.cjs
PIP_PRODUCTION=1 node offline/pip-learning.cjs
PIP_TIMING=1 node offline/pip-learning.cjs
node tests/pip/production/run.mjs
node tests/pip/production/profile.mjs
```

For the original run, install the same dependencies in a separate clean worktree at cd651b011f6aad8ed594ec9744728869a1dd23b8. Pass its absolute root as the first argument to the candidate run.mjs and profile.mjs. For timing, build that worktree and run the candidate offline/pip-learning.cjs by absolute path with the original working directory and PIP_TIMING=1. Compare rows excluding ms. Never overwrite frozen results.

For a separately approved synthetic live evaluation, inject the configured GEMINI_API_KEY through the process environment and run `node --import tsx tests/pip/production/live.ts`. Up to 19 SDK requests. This can consume quota. Never pass a key on the command line or include request bodies in logs. No live step runs on ordinary pushes. The temporary branch credential job was removed after the two recorded runs.

On Windows after the offline build, run the two locked commands in [.github/workflows/pip-qualification.yml](../../.github/workflows/pip-qualification.yml). The branch workflow only runs Windows verification for a push marked `[pip-verify]`. It cannot publish.
