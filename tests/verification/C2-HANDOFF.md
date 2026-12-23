# StudyFlow runtime handoff to Agent C

**C2 completed the private runtime checks for #111, #112 and #124.** All six combined checks and all 11 candidate browser probes passed. Installed Windows–Android LAN acceptance and Android device performance remain open. Agent C retains independent QA, the 30-issue report and all integration decisions.

## Revisions covered

| Role | Exact revision |
|---|---|
| Tested checkpoint | `f6da48a10c990f682b8317bd50ac751d22924ca2` |
| A · Android | `41360976cb8b003f23eab1146236d2c06c8ef0f0` |
| B · sync | `c5b3397b430319f4b4ddfd6e93942cd22ba02c5f` |
| C · harness in the checkpoint | `19fc97a137f4697dd56a8be57ec2534b4676aa32` |
| Integration comparison | `549dd40549e43d3e9823f97054ac72e6231bb3ec` |
| Historical comparison | `96d02cdddd4d3898feda92068cbcac3d6a9881c0` |

A and B matched their remote tips at the end of the run. This handoff follows C's later verification commit `5cb07b28f95db648ad0fadd8d89b82c33cfaa0fc`. Its independent replay test was outside the tested checkpoint. No results here apply to a future integrated revision.

## #111 and #112 · Android package, sync and recovery

- The 4,696,830-byte debug APK verified with one v2 signer. Package `io.github.gaganaweerakoon.studyflow.mobilepreview4` reported `2.2.1-preview` (6), minimum SDK 26 and target SDK 35. All 167 web files matched byte for byte. SHA-256 was `fb2032621ef3ab28cb150ad4669f5f5e53c533e13775ea8797642718a1ba1d3d`.
- Both APK comparisons exited 1 on the separate requirement that non-web entries stay identical. Only `classes3.dex` differed from each baseline. All three signatures and web payloads verified.
- 115 Node tests, 32 Rust tests and one Python test passed. Rust ignored one crash-child helper. Both TypeScript checks and the offline web build passed.
- After partial approval and page reload, SQLite held two unique task IDs. IndexedDB held only the original phone task and no decks. The same deferred keys returned on reconnect. Following approval, conflict resolution, deletion and reload, persisted phone tasks and decks matched the desktop projection. Themes stayed separate. A 180,000-byte attachment matched on readback and was not retransmitted.
- Bidirectional live edits, pause across reload, zero new sync packets during the 2.2-second pause observation, explicit approval on resume, and revocation passed. The linked fixture counted six idle packets totaling 2,544 encoded application bytes in 2.3 seconds.

| Pinned TLS loopback direction | Edits | Median | Nearest-rank p95 |
|---|---:|---:|---:|
| PC to phone | 20 | 501.5 ms | 900 ms |
| Phone to PC | 20 | 481 ms | 963 ms |

The Linux Rust peer used synthetic stores and immediate polling. The separate paired browser fixture used real SQLite and IndexedDB with simulated IPC and networking. Paired restarts reloaded pages. The unpaired browser test restarted Chromium three times.

## #124 · Browser findings

Measurements below are median / p95 in milliseconds. The populated fixture had 1,000 tasks, 100 notes and a 50,000-character draft. Each row used 20 samples except draft saves (40) and PDF turns (10).

| Measurement | Historical | Integration | Candidate |
|---|---:|---:|---:|
| Populated Home reload | 305.9 / 382.4 | 467.4 / 2997.8 | 472.25 / 716.5 |
| Populated Tasks navigation | 67.15 / 163.2 | 94.15 / 261.7 | 73.65 / 220.1 |
| Tasks navigation with 8 MiB attachment | 94.25 / 110.6 | 81.55 / 182.9 | 71.8 / 140 |
| Task save with attachment | 89.7 / 157.5 | 56.85 / 139.9 | 82.35 / 201.9 |
| Draft save with attachment | 120.45 / 189.9 | 32.85 / 74.8 | 59.8 / 152.5 |
| 12-page PDF turn | 377 / 2013 | 48 / 348 | 44.5 / 61 |

**Performance concerns.** Both populated navigation p95s exceeded the proposed 100 ms target. Attachment save p95s worsened against integration. Repeat these cases under matched load before attributing the differences to code. Browser reloads cannot establish Android cold-start performance.

**PDF and recovery.** Integration failed the hidden-canvas assertion twice at `tests/mobile/pdf-lifecycle.mjs:74`. Editing retained two workers and 19,796,000 canvas bytes. The candidate passed with one worker and 9,800,000 bytes. The historical run used the documented baseline exemption for those limits. Candidate recovery passed renderer crash, interrupted draft save, denied storage, rollback to the old reader and two launches after migration.

## Evidence still needed

1. For #111 and #112, record installed builds, OS and WebView versions on a real Windows–Android pair. Check populated pairing, deferred approvals through native restart, conflicts, duplicate IDs, attachment bytes, pause, revocation and re-pair. Measure 20 durable edits each way with normal polling and capture idle network bytes. Exercise force-stop, permission and network changes, reminders and focus ownership.
2. For #124, repeat cold launch, navigation, attachment saves and PDF transitions on constrained, mid-range and flagship Android hardware. Separate offline and paired runs. Record installed size, frame timing, memory, wakeups and battery.
3. Rerun affected checks on the exact revision Agent C selects for integration. Keep the private evidence separate from any public issue or distribution channel.

## Reproduction and private evidence

Use [the paired test instructions](../lan/VERIFY.md) and [the benchmark guide](benchmark/README.md) at the tested checkpoint. C2 used Linux x86-64, Chromium 156.0.8078.79, Node 24.22.3, Java 17, Gradle 8.11.1 and SDK 35. Existing npm-resolved dependencies were used because Bun was unavailable. Frozen Bun reproducibility remains unverified.

The earlier sessions and `7137654` build were unavailable. C2 rebuilt the checkpoint and both comparisons, used a fresh Rust target for both examples, and ran the browser probes serially with other builds stopped and original timeouts unchanged. All runtime data was synthetic and confined to loopback.

The private companion files are `verification.md`, `reproduce.md` and `C2-evidence.tar.gz`. The archive contains commands, logs, sample arrays and probe exit records. Its SHA-256 is `efe2870f7b81636fd19b5cb44516f489b5699f8a35c6d63a18f0846b9d2bfa4c`.
