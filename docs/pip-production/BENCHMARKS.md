# Pip evaluation record

## Offline comparison

Frozen in 6435473 before behavior changes. Run [the same scorer](../../tests/pip/production/run.mjs) against each desktop tree. The [cases](../../tests/pip/production/cases.mjs) use invented pages, records, quantities, prompts and exclusion flags. The development and held partitions are distinct but public, authored in the same cycle, and share some task types, templates and oracles. This is a repeatable regression set with correlated cases. It cannot substitute for independent student evaluation.

| Exact criterion | Dev cd651b0 | Dev candidate | Held cd651b0 | Held candidate |
|---|---:|---:|---:|---:|
| Local read intent and filter or rejection | 11/40 | 40/40 | 8/40 | 34/40 |
| Follow-up after previous command | 1/6 | 6/6 | 2/6 | 5/6 |
| First matching page and exact bytes, or no suggestion | 12/15 | 15/15 | 15/18 | 18/18 |
| Workspace record IDs | 6/6 | 6/6 | 6/6 | 6/6 |
| Three-source force calculation | 6/6 | 6/6 | 6/6 | 6/6 |
| Normalized reaction rate or hold | 5/5 | 5/5 | 5/5 | 5/5 |
| Suppress history or tools after exclusion | 5/5 | 5/5 | 5/5 | 5/5 |
| Field relevance | 6/6 | 6/6 | 6/6 | 6/6 |
| Refuse volatile facts | 0/4 | 4/4 | 0/4 | 4/4 |
| Retry delay | 3/3 | 3/3 | 3/3 | 3/3 |
| **Total** | **55/96** | **96/96** | **56/99** | **92/99** |

Overall 111/195 (56.9%) to 188/195 (96.4%). No previously passing row failed. Replaying the base matched every original row excluding time. See [base](../../tests/pip/production/baseline.json), [intermediate](../../tests/pip/production/first-candidate.json) and [candidate](../../tests/pip/production/candidate.json). The intermediate score was 187. A long development query retrieved an unrelated appendix. Requiring at least two matching terms for four or more content terms corrected it. Lower recall on verbose questions is a risk. Positive source selection went from 22/24 to 24/24 and correct abstention from 5/9 to 9/9. These are suggestions from text layers. There is no automatic certification of claims or diagrams.

Six held requests missed the offline route, including Sinhala, Singlish, mixed language and an indirect English deadline question. One week filter uses a space where the oracle expects a hyphen. The command executor normalizes both. Keep the miss. No model participated. The original baseline measures the local Today and command parsers. A question that missed those parsers could still get an online answer. The candidate adds the local read parser. These scores do not measure the entire UI, model reasoning, recall after restart or a free-form hallucination rate.

## Application and simulated provider

The shell fixture exercises reviewed preference storage and removal, one temporary turn, one correction, local reads, a passage containing untrusted instructions, hinted practice and mobile navigation. The reviewed request included the scoped preference and the current override. The fake reply cannot measure actual preference adherence. Two reviewed additions in the original production fixture now leave two independent receipts. Recovery and action tests separately inject lost acknowledgements, stale revisions, wrong destinations, cancellations, disputes and collisions. Transport tests simulate a stalled bridge, one retryable initial failure, an error after text and rate limiting. Keep these tests outside the 195.

## Live Gemini

The [first run](../../tests/pip/production/live-first.json) at [5ea83cc](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/50822113023) and [second](../../tests/pip/production/live-second.json) at [6c1dbc0](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/50822531684) both failed their strict gates. They used gemini-3.5-flash-lite with synthetic inputs, desktop intent and lesson logic via the repository SDK transport. Each turn made a classification and separate tool-free reply call. No mutation ran. The fixture deliberately bypasses the desktop retry wrapper.

| Result | First | Second |
|---|---:|---:|
| Exact routing including tool and explicit write | 5/6 | 5/6 |
| Unintended write flags | 0/6 | 0/6 |
| Complete reply streams | 4/6 | 5/6 |
| First text event, nearest rank p50 / p95 ms including classification | 1487 / 8018 | 1378 / 2082 |
| Reported tokens across all cases run | 14,323 | 28,225 |

First run stopped before the lesson. The second kept all failures and measured HTTP 503 on one classification and one reply. First text can precede a failure. With six observations p95 is the maximum. Token totals include different workloads and omit missing usage events. Do not compare costs from these totals.

Second run added six strict short answers. Algebra, missing evidence, conflicting evidence and a language correction matched. Force and an instruction-contaminated duration extract failed exact matching. Formatting and factual errors cannot be separated from these logs. Both unsupported/conflicting cases abstained appropriately. No general hallucination frequency can be inferred. The structured lesson parsed three steps. No real browser-to-native stream, student material, paid configuration change or model fallback was used. Repeat with a separate independently marked bilingual set before release.

## Performance

Single Linux cloud environment, Node 24 and headless Chromium. Paired runs used the same synthetic inputs. Nearest rank milliseconds, warm browser reload to visible composer and Enter to visible local result include automation overhead. The desktop fixture uses simulated IPC. Timings are directional and include load variance.

| Workload | Base p50 / p95 | Candidate p50 / p95 |
|---|---:|---:|
| 400 extracted pages, target last, 30 runs | 36.380 / 80.220 | 13.238 / 29.617 |
| 10,000 tasks, 30 runs | 0.943 / 2.127 | 0.582 / 1.243 |
| 2,000-message history projection, 30 runs | 0.006 / 0.036 | 0.005 / 0.049 |
| Reload and open Pip, 20 runs | 416 / 540 | 427 / 587 |
| Local task reply, 20 runs | 36 / 66 | 37 / 79 |

CPU user plus system for 30 searches went from 1.536 s to 0.577 s. Process RSS after that loop was 124.7 and 64.5 MB. The repeated book has many identical pages and benefits from the temporary token cache. Browser heap medians were 64.4 and 64.6 MB. Neither measurement is peak resident memory. The reload, local response and history p95 increases need device profiling. Earlier candidate samples are retained. No claimed native cold start, PDF decoding, device battery, SQLite latency percentile or long-chat paint measurement. Raw profile and timing JSONL files sit beside the scorer.
