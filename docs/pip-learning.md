# Pip learning checklist

The reconstruction baseline is 752c4f1 on pip/free-essentials. Complete means the specified local workflow works with the documented inputs. Partial means a significant capability or end-to-end check remains. Missing capabilities are listed explicitly. No installed Windows or live Gemini result is inferred from mocks.

| # | Area | Status | Evidence and remaining limits |
|---|---|---|---|
| 01 | Graphs and simulations | Complete | Lab.tsx and math.ts plot two real functions, coefficients, zoom, pan, trace, quadratic, wave and ideal projectile presets. InteractiveWidget.tsx adds keyboard tracing, curve toggles and zoom in ordinary replies. plot.ts splits curves across detected poles. |
| 02 | SVG explanations | Partial | LessonView.tsx and SafeSvgRenderer.tsx offer interactive term nodes and sanitized chat diagrams. A directed sequence shows step order. Scientific illustration quality still depends on model output. |
| 03 | Search and citations | Partial | External.tsx opens a confirmed browser search. Students can keep four named research excerpts alongside a document. lesson.ts lists all supplied excerpts containing a quote and rejects redaction placeholders. Automatic Search grounding is missing on this tier. A match does not verify a claim. |
| 04 | Tutoring | Partial | Three styles, hints and answer reveal work. Eligible chat answers open as editable source material via Study this reply. Live multi-turn coaching is unverified. |
| 05 | Reasoning | Partial | Quick, Guided and Deep map to LOW, MEDIUM and HIGH in both transports. Mocked and native request tests pass. Live quality remains unverified. |
| 06 | Memory | Complete | Explicit device preferences use the Pip workspace scope. Temporary chats skip storage. Existing studyPreferences.ts handles conversational memory. |
| 07 | Documents | Partial | Uses the local PDF text layer without generating page images. Ranks pages locally. The browser fixture verifies page selection and excludes PDF bytes. Up to five 3,000-character excerpts. Image-only pages need transcription. |
| 08 | Notes and materials | Complete | LessonView.tsx creates a note with recall prompts, cards and an exam through existing workspace APIs. |
| 09 | Quizzes | Complete | Timed exact-choice grading, answer feedback and missed-only retries. Each round uses its own denominator. |
| 10 | Flashcards | Complete | Due review goes through AppContext.reviewFlashcard and the existing spaced repetition scheduler. |
| 11 | Planning | Complete | planning.ts ranks misses and due cards. It previews five local days, skips busy days and checks conflicts again on approval. |
| 12 | Workspace actions | Partial | A single approval adds selected pack items. Calendar writes are reviewed separately. No unattended edits or transactional rollback across independent stores. |
| 13 | Analytics | Complete | Practice attempts retain questions, marks and timestamps. Review ranks misses by rate then count. |
| 14 | Concept maps | Partial | Parent terms are constrained to earlier steps. Richer relationship visualization is missing. |
| 15 | Equations | Complete | Numerical real roots and intersections in the displayed interval. An optional tangent follows the trace. Simple y = x^2 lines can be opened from replies. Finite sampling may miss close or steep roots. No symbolic proof. |
| 16 | Code and data | Complete | Local math, paired data, population SD, linear fit and opt-in MicroPython run offline. A Python block in a selected reply can be reviewed and run manually. No CPython packages or filesystem. |
| 17 | Export | Complete | Chromium checks six downloads covering notes, cards, exams, data and two SVGs. Results export is also available after grading. |
| 18 | Long context | Partial | Existing replyRecovery.ts checkpoints chat. Study Tools ranks up to 200 turns and selects up to four chronologically ordered excerpts. Opt-in session recovery keeps two or more completed steps across reloads in the same workspace tab. The current unfinished step and source labels are omitted. |
| 19 | Offline learning | Complete | Term-definition lessons, extractive gap questions from prose and local practice work without Gemini. |
| 20 | API optimization | Partial | Settings compares measured attempts and provider-reported usage with configurable caps. Lessons pick an eligible free model or respect a manual selection, with one reviewed call and no automatic retry. Other devices, unknown usage and future token costs cannot be enforced locally. |

## Missing or unverified

- Google Search grounding remains disabled for the current free models. Search opens externally after confirmation. Citations refer to text the student supplies.
- A successful live run verifies the selected model and repository test project at that time. Other models, quotas and teaching quality across turns need separate evaluation.
- The Windows acceptance fixture uses a disposable app identifier and test credentials. Installed upgrades, production key storage and signed update downloads are separate release checks.
- Session recovery saves complete steps when enabled. It cannot recover incomplete JSON fields or a running exam after a reload.

## Provider review

Checked Google's [pricing](https://ai.google.dev/gemini-api/docs/pricing), [thinking](https://ai.google.dev/gemini-api/docs/thinking), [structured output](https://ai.google.dev/gemini-api/docs/structured-output), [Search](https://ai.google.dev/gemini-api/docs/google-search) and [code execution](https://ai.google.dev/gemini-api/docs/code-execution) documentation. All three catalog models list free input and output, support the three shared thinking levels and list Google Search grounding as unavailable in the free tier. A paid project's complimentary quota does not qualify. Google lists Python code execution at the model's token rates. A billed key can incur charges. Recheck project availability in AI Studio before live testing.

## Python isolation

The existing Study Lab Pyodide worker depends on a CDN and a JavaScript bridge. Pip instead loads the pinned [MicroPython WebAssembly port](https://github.com/micropython/micropython/tree/v1.29.0/ports/webassembly) from the app bundle on first execution. Only the WASM asset is used. The custom host in python.ts exposes output, time, pseudorandom numbers and internal interpreter calls. Filesystem operations return errors. Browser and network bridges are absent. Each run gets a disposable worker, a 1 MiB Python heap, 32,000 bytes each for source and output, a 15 second startup deadline and a 2.5 second run deadline. Printed output is plain text. Review the WASM imports and ABI before changing the pinned version. Chromium checks worker termination and a fresh execution using graph data. This is a limited educational runtime, not an audited system sandbox.

## Verification

Run [Pip live Gemini and Windows persistence](https://github.com/gaganaweerakoon/StudyFlow/actions/workflows/pip-live.yml) on the candidate branch with **browser_only** unchecked. Verify all three jobs on the same commit before release.

- The browser job exercises chat and the production Offline frontend with simulated IPC and Gemini responses. It checks six downloads, saved practice, local Python timeouts, PDF excerpt privacy and lesson recovery.
- The multilingual job uses the repository test key with synthetic prompts. It checks six language and routing cases, then streams one Quick lesson through the production JSON schema and parser. It reports counts and timings without logging lesson content.
- The Windows job runs Rust and companion tests, then builds a temporary WebView app without an installer. It checks that a Sinhala clarification produces one PDF-based note with linked flashcards in SQLite and leaves the calendar unchanged.

Use the pinned Bun version and frozen lockfile. Run the following from the checkout with Node and Rust available. The browser fixture uses disposable Tauri IPC, rejects external requests and accepts PIP_DRIVER and PIP_CHROMIUM paths if Playwright or Chromium is installed externally.

```sh
bun run lint
node --import tsx --test src/assistant/*.test.ts src/assistant/learning/*.test.ts server/studyAssistant.test.ts
cargo test --locked --manifest-path src-tauri/Cargo.toml -p studyflow-assistant
node offline/prepare.mjs
node offline/pip-check.mjs
bun run build:offline
node offline/pip-learning.cjs
```
