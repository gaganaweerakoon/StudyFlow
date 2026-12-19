# Pip learning checklist

The reconstruction baseline is 752c4f1 on pip/free-essentials. Complete means the specified local workflow works with the documented inputs. Partial means a significant capability or end-to-end check remains. Missing capabilities are listed explicitly. No installed Windows or live Gemini result is inferred from mocks.

| # | Area | Status | Evidence and remaining limits |
|---|---|---|---|
| 01 | Graphs and simulations | Complete | Lab.tsx and math.ts plot two real functions, coefficients, zoom, pan, trace, quadratic, wave and ideal projectile presets. |
| 02 | SVG explanations | Partial | LessonView.tsx and SafeSvgRenderer.tsx offer interactive term nodes and sanitized chat diagrams. A directed sequence shows step order. Scientific illustration quality still depends on model output. |
| 03 | Search and citations | Partial | External.tsx opens a confirmed browser search. lesson.ts accepts quotes only if found in a supplied excerpt. Automatic Search grounding is missing on this tier. A match does not verify a claim. |
| 04 | Tutoring | Partial | Three styles, hints and answer reveal work. Eligible chat answers open as editable source material via Study this reply. Live multi-turn coaching is unverified. |
| 05 | Reasoning | Partial | Quick, Guided and Deep map to LOW, MEDIUM and HIGH in both transports. Mocked and native request tests pass. Live quality remains unverified. |
| 06 | Memory | Complete | Explicit device preferences use the Pip workspace scope. Temporary chats skip storage. Existing studyPreferences.ts handles conversational memory. |
| 07 | Documents | Partial | Uses the Notes converter and ranks text pages locally. Up to five 3,000-character excerpts. Image-only pages need transcription. |
| 08 | Notes and materials | Complete | LessonView.tsx creates a note with recall prompts, cards and an exam through existing workspace APIs. |
| 09 | Quizzes | Complete | Timed exact-choice grading, answer feedback and missed-only retries. Each round uses its own denominator. |
| 10 | Flashcards | Complete | Due review goes through AppContext.reviewFlashcard and the existing spaced repetition scheduler. |
| 11 | Planning | Complete | planning.ts ranks misses and due cards. It previews five local days, skips busy days and checks conflicts again on approval. |
| 12 | Workspace actions | Partial | A single approval adds selected pack items. Calendar writes are reviewed separately. No unattended edits or transactional rollback across independent stores. |
| 13 | Analytics | Complete | Practice attempts retain questions, marks and timestamps. Review ranks misses by rate then count. |
| 14 | Concept maps | Partial | Parent terms are constrained to earlier steps. Richer relationship visualization is missing. |
| 15 | Equations | Complete | Numerical real roots and intersections in the displayed interval. An optional tangent follows the trace. Simple y = x^2 lines can be opened from replies. Finite sampling may miss close or steep roots. No symbolic proof. |
| 16 | Code and data | Partial | Strict local math, paired data, population SD and linear fit work. The existing Study Lab Pyodide worker uses a CDN and a JS bridge. It is unsuitable for automatic execution of model output or the Offline CSP. |
| 17 | Export | Complete | Chromium checks six downloads covering notes, cards, exams, data and two SVGs. Results export is also available after grading. |
| 18 | Long context | Partial | Existing replyRecovery.ts checkpoints chat. Study Tools ranks up to 200 turns and selects up to four chronologically ordered excerpts. Opt-in session recovery keeps two or more completed steps across reloads in the same workspace tab. The current unfinished step and source labels are omitted. |
| 19 | Offline learning | Complete | Term-definition lessons, extractive gap questions from prose and local practice work without Gemini. |
| 20 | API optimization | Partial | Settings compares measured attempts and provider-reported usage with configurable caps. Lessons pick an eligible free model or respect a manual selection, with one reviewed call and no automatic retry. Other devices, unknown usage and future token costs cannot be enforced locally. |

## Provider review

Checked Google's [pricing](https://ai.google.dev/gemini-api/docs/pricing), [thinking](https://ai.google.dev/gemini-api/docs/thinking), [structured output](https://ai.google.dev/gemini-api/docs/structured-output), [Search](https://ai.google.dev/gemini-api/docs/google-search) and [code execution](https://ai.google.dev/gemini-api/docs/code-execution) documentation. All three catalog models list free input and output, support the three shared thinking levels and list Google Search grounding as unavailable in the free tier. A paid project's complimentary quota does not qualify. Google lists Python code execution at the model's token rates. A billed key can incur charges. Recheck project availability in AI Studio before live testing.

## Verification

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
