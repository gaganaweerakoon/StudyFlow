# StudyFlow C2 runtime evidence for #111, #112 and #124

Checkpoint run on Linux x86-64 using synthetic workspaces. The browser was Chromium 156.0.8078.79 with Playwright Core 1.66.1. The host quota was four CPUs and 16 GiB. Runtime tests had only a loopback interface.

**All six combined checks and all 11 candidate browser probes passed.** Populated Tasks navigation exceeded the proposed 100 ms budget at p95. Attachment saves were slower at p95 than on integration. The integration PDF lifecycle failure reproduced twice. Installed device and physical LAN results remain open.

[Handoff](../C2-HANDOFF.md) · [Reproduction instructions](reproduce.md) · [Sanitized test evidence](evidence.json)

## Source identification

| Role | Git object |
|---|---|
| Tested checkpoint | `f6da48a10c990f682b8317bd50ac751d22924ca2` |
| Tested tree | `1b018bc55469232f11442cac85e606d3f3c6542c` |
| A + B parent | `5f5d63b9b326d2dcb003a73613263b25aac6ca29` |
| A · Android | `41360976cb8b003f23eab1146236d2c06c8ef0f0` |
| B · sync | `c5b3397b430319f4b4ddfd6e93942cd22ba02c5f` |
| C · verification | `19fc97a137f4697dd56a8be57ec2534b4676aa32` |
| Integration | `549dd40549e43d3e9823f97054ac72e6231bb3ec` |
| Historical | `96d02cdddd4d3898feda92068cbcac3d6a9881c0` |

The checkpoint was a disposable local commit. The A and B remote tips matched the tested inputs at verification time. The reproduction instructions rebuild the same source tree from the three branch revisions. The later independent replay test in 5cb07b2 was outside this run.

## Test accounting

| Check | Result |
|---|---|
| VERIFY.md Node suite · Pacific/Honolulu | 112 passed, 0 failed, 0 skipped |
| Additional receipt-recovery suite | 3 passed |
| Paired SQLite backup and duplicate validator | 1 passed |
| Rust · locked, offline, fresh target | 32 passed, 0 failed, 1 ignored crash-child helper |
| TypeScript root and separate frontend | Both passed |
| Offline desktop web bundle | Built with nonfatal bundler warnings |
| tests/lan/combined.sh | All 6 child commands passed, exit 0 |

The Node and Python checks use fixtures. The Rust tests executed on Linux. The [sanitized evidence](evidence.json) includes the latency samples, test counts, APK measurements, probe statuses and browser aggregates. Both latency series are keyed by the sending side.

## Android debug APK evidence

Candidate `f6da48a10c990f682b8317bd50ac751d22924ca2` was compared with the previous app (`96d02cd`) and the integration baseline (`549dd40`). Sizes below are exact byte counts.

| Revision | APK bytes | Web asset entries | Web bytes | Compressed web bytes | APK SHA-256 |
| --- | ---: | ---: | ---: | ---: | --- |
| `96d02cd` | 5,315,960 | 207 | 6,257,776 | 3,593,521 | `7353d12ac45e6804a3b213c02b6c28fd3af3a953772142b680b25ce7ad30333e` |
| `549dd40` | 4,686,818 | 167 | 5,446,181 | 2,971,207 | `64a8956bf5e6f7103b89a0733490001d25f81719bae683191ff1ad93eef23ea6` |
| `f6da48a` | 4,696,830 | 167 | 5,462,303 | 2,977,729 | `fb2032621ef3ab28cb150ad4669f5f5e53c533e13775ea8797642718a1ba1d3d` |

The candidate is 619,130 bytes smaller than `96d02cd` (11.65%) and 10,012 bytes larger than `549dd40` (0.21%). The previous app contained 40 fallback font files totaling 624,307 compressed bytes. Both later APKs contain zero entries in that measured fallback-font category.

All three APKs have package `io.github.gaganaweerakoon.studyflow.mobilepreview4`, version code `6`, version name `2.2.1-preview`, compile and target SDK 35, and minimum SDK 26. The recorded APK badging output matches, including permissions and supported screens. `apksigner` verified APK Signature Scheme v2 with one signer on each build. The recorded environment used Temurin JDK 17.0.21.1, Android API 35 and Build Tools 35.0.0.

`classes3.dex` was the only changed ZIP entry outside `assets/` in either comparison. All web files matched their packaged bytes. The non-web equality check returned status 1 for each baseline, so the full APK size differences include native bytecode changes. This evidence covers debug package contents and signature verification. Installed disk use, runtime behavior and release signing require separate evidence.

## Transport and persistence evidence

The combined run passed on revision `f6da48a10c990f682b8317bd50ac751d22924ca2` (tree `1b018bc55469232f11442cac85e606d3f3c6542c`).

- **Mounted desktop and phone with real SQLite and Chromium IndexedDB.** Both pages reloaded with independent offline data before first sync. The run verified review deferral with no premature content write, partial approval from each screen, automatic edits in both directions, conflict review after offline divergence, deletion held for approval, and simulated revocation. The Chromium and Rust storage processes stayed running during these paired page reloads. A separate unpaired Chromium test covered cold launch, add/edit/delete, and three browser process restarts.
- **What was read back after reload.** After the first partial approval, the SQLite snapshot contained exactly the two expected task titles and two unique task IDs. The phone’s IndexedDB still contained only its original task and no decks. Reconnect showed the same deferred review keys. After the approved deletion and another reload of both pages, each side had one task. The phone’s persisted task and deck arrays matched the desktop’s wire projection exactly. Desktop and phone themes remained `midnight` and `light`, respectively. After simulated revocation, both task arrays still matched the recorded result. The equality and duplicate assertions cover these named records and checkpoints.
- **Attachments and idle traffic.** A 180,000-byte text attachment matched byte-for-byte on SQLite readback and retained the same encoded file on reconnect. Only one encoded packet exceeded 256 KiB across the transfer and reconnect, and IndexedDB still held one note. During a separate 2.3-second idle window, six `poll` or `live` packets totaled 2,544 encoded application bytes. That count excludes network and TLS overhead.
- **Pinned TLS loopback.** The Linux Rust fixture passed confirmation, invitation-reuse rejection, v2 handshake, revocation, recovery after the phone reopened its synthetic store before applying an already-issued commit, reviewed PDF and ink transfer, and compact reconnect. A separate run used the production Android web bundle in Chromium with real IndexedDB and a bridged TLS connection. It verified that pause survived page reload, stopped traffic during the measured interval, and required approval after resume. Its two individual edit samples were 937 ms desktop to phone and 679 ms phone to desktop. The phone-to-desktop sample included a deliberately held poll.

| Direction | Samples | Median | p95 |
| --- | ---: | ---: | ---: |
| Desktop to phone | 20 | 501.5 ms | 900 ms |
| Phone to desktop | 20 | 481 ms | 963 ms |

The latency distribution starts polling immediately after each edit and includes the commit and acknowledgement. It uses pinned TLS loopback and synthetic storage, so it excludes the normal foreground polling wait. The mounted SQLite and IndexedDB pairing uses simulated IPC and networking. Installed Windows–Android pairing, native process restart, and healthy physical-LAN latency still require device runs.

## Chromium performance and recovery

Values are **median / nearest-rank p95 in milliseconds**. Each app used the checkpoint probes, Chromium on Linux, synthetic IndexedDB and a loopback server. The regular browser run excludes onboarding and the first migration. Populated means 1,000 tasks, 100 notes and a 50,000-character draft. The larger case adds an 8 MiB Blob. The historical app ran first, then the candidate and finally integration. Host scheduling and run order may influence observed differences. A single run cannot establish causality.

| Fixture | Browser metric in ms | n | 96d02cd | 549dd40 | f6da48a |
|---|---|---:|---:|---:|---:|
| Empty | Home reload | 20 | 222.25 / 350.5 | 456.25 / 728.5 | 298.9 / 382.2 |
| Empty | Tasks navigation | 20 | 20.45 / 32.9 | 23.45 / 103.8 | 15.85 / 33.7 |
| Populated | Home reload | 20 | 305.9 / 382.4 | 467.4 / 2997.8 | 472.25 / 716.5 |
| Populated | Tasks navigation | 20 | 67.15 / 163.2 | 94.15 / 261.7 | 73.65 / 220.1 |
| Populated | Task save | 20 | 54.9 / 95.7 | 81.35 / 181.3 | 54.9 / 75.8 |
| Populated | Draft save | 40 | 85.85 / 162.5 | 74.75 / 254.4 | 52.85 / 150.7 |
| Populated | Input handling | 40 | 38.95 / 65.5 | 4.9 / 20.5 | 3.3 / 10.3 |
| Populated + 8 MiB | Home reload | 20 | 450.1 / 920.4 | 438.55 / 8619.2 | 542.4 / 879.6 |
| Populated + 8 MiB | Tasks navigation | 20 | 94.25 / 110.6 | 81.55 / 182.9 | 71.8 / 140 |
| Populated + 8 MiB | Task save | 20 | 89.7 / 157.5 | 56.85 / 139.9 | 82.35 / 201.9 |
| Populated + 8 MiB | Draft save | 40 | 120.45 / 189.9 | 32.85 / 74.8 | 59.8 / 152.5 |
| Populated + 8 MiB | Input handling | 40 | 40.45 / 82 | 2.05 / 9.8 | 3.4 / 9.3 |
| 12-page PDF | Turn | 10 | 377 / 2013 | 48 / 348 | 44.5 / 61 |
| 48-page vector PDF | Turn incl. driver | 10 | 735 / 1301 | 286.5 / 432 | 340.5 / 402 |

### What changed

- **Tasks navigation.** Candidate median stayed below 100 ms in all three fixtures. With a populated workspace, its p95 reached 220.1 ms and 140 ms with the Blob. Both exceeded 100 ms. On these two fixtures, p95 improved from integration and worsened from the historical build.
- **Home.** The candidate's worst reload p95 was 879.6 ms. The comparable integration run had a long tail, with p95 up to 8,619.2 ms. All three candidate reload medians exceeded those of the historical app. These are browser reloads. The proposed installed cold-start target of 2,000 ms still requires device data.
- **Saves.** Relative to integration, task and draft p95 improved without an attachment. With an 8 MiB attachment they worsened from 139.9 to 201.9 ms for tasks and 74.8 to 152.5 ms for drafts. The two newer revisions both requested zero Blob bytes for those edits. The older revision referenced 167,772,160 Blob bytes during 20 task saves and 335,544,320 during 40 draft saves. Logical write counts exclude physical I/O and storage deduplication.
- **Recovery.** The candidate passed renderer crash and persistent reopen, failed draft write with last-good recovery, discard across reload, denied storage with Retry, and interrupted upgrade with rollback. The old reader reopened the confirmed profile. Two subsequent candidate launches preserved task, timer, onboarding, draft, attachment, and journal, with one migration revision increment. First Tasks/Notes navigation took 42/322 ms empty and 36/335 ms populated, one observation per destination per profile. These individual Notes measurements exceeded 100 ms.
- **PDF.** The ordinary fixture uses a synthetic 12-page file with 4 MiB padding. Its scripted checks include rapid navigation, zoom, annotation persistence by page, removal and malformed input. The separate vector test uses a 48-page workbook and includes Playwright overhead in its timings. Heap and canvas measurements in that probe are snapshots.
- **Rendering.** The candidate font probe loaded 20 KaTeX faces, rendered math and decoded the packaged artwork. Motion timings below are median / p95 in ms. The frame-interval counts come from browser animation callbacks and cannot establish sustained device FPS.

| Revision | Motion | Open, n=10 | Close, n=10 | Route, n=20 | Intervals >17 ms |
|---|---|---:|---:|---:|---:|
| 96d02cd | reduce | 101 / 1293 | 70 / 897 | 100 / 725 | 32 / 43 |
| 96d02cd | no-preference | 57 / 677 | 78 / 533 | 71 / 1182 | 34 / 44 |
| 549dd40 | reduce | 62 / 103 | 48 / 75 | 55 / 91 | 24 / 41 |
| 549dd40 | no-preference | 27 / 42 | 43 / 113 | 48 / 75 | 26 / 42 |
| f6da48a | reduce | 85 / 162 | 78 / 159 | 76 / 144 | 28 / 41 |
| f6da48a | no-preference | 34 / 55 | 26 / 56 | 51 / 103 | 21 / 41 |

The list counts use the populated fixture. The six views contributed 20 scroll intervals each. The heap columns show JavaScript heap after forced collection before and after three navigation cycles. They exclude the rest of the browser and operating system.

| Revision | Repeated date formatting calls | JS heap before → after (bytes) | Task rows | Subject task rows | List intervals >17 ms |
|---|---:|---:|---:|---:|---:|
| 96d02cd | 910 | 7,492,184 → 7,683,724 | 30 | 1000 | 11 / 120 |
| 549dd40 | 0 | 7,326,388 → 7,545,148 | 30 | 30 | 4 / 120 |
| f6da48a | 0 | 7,378,548 → 7,592,296 | 30 | 30 | 1 / 120 |

### Browser results and failures

**All 11 candidate browser probes passed** in the performance and recovery series. Across all revisions, 23 of 24 distinct revision/probe combinations passed. The two build steps in the runner also passed. The one failing combination was repeated once and failed again. The exit record below lists all 27 invocations including the two builds and retry.

- **Integration 549dd40 failed twice at pdf-lifecycle.mjs line 74.** The hidden reader canvas remained allocated when editing. Each run showed two PDF workers and 19,796,000 canvas bytes. Its vector timing row above is partial, recorded before that assertion on attempt one. Attempt two recorded 392.5 / 1,033 ms across 10 turns before the same failure. The later lifecycle assertions did not execute for this revision.
- **Candidate f6da48a passed** with one worker and 9,800,000 canvas bytes while editing. Returning restored page 11 at 150% zoom and exiting removed the canvas. The historical 96d02cd run recorded two workers and 19,796,000 bytes. Its documented BASELINE mode omits the newer hidden-canvas and memory limits.
- The ordinary PDF runs all passed with 11 / 1 / 1 file reads in historical, integration and candidate order. The candidate also passed confirmed setup, timer claims and handoff, failed reset, saved-event gating and reload, plus the extended list probe including capped subject and goal rows. None of the local runs required a navigation or PDF timeout change.
- The two APK comparison exits are separate from this browser table. Both were caused by classes3.dex. All packaged assets matched again after the verification runner rebuilt the web outputs. The scripts used existing npm-resolved dependencies, so a frozen Bun environment remains unverified.

## Evidence limits

No app was installed and no emulator or physical device was used. A browser page reload, a renderer crash, an interrupted IndexedDB upgrade and a Linux TLS connection cover different failure modes. None establishes installed Windows–Android LAN acceptance. The measurements leave native onboarding and upgrade, force-stop and device restart, real radio changes, native permissions and key storage, OS alarms, end-to-end durable visibility under natural polling, physical idle traffic, cold process start, installed storage, PSS, frame timelines and battery unmeasured. No Android device tier or paired performance mode was tested.

Independent QA, the full issue report and integration decisions remain with Agent C. Repeat affected checks against the final integrated tree.

## Browser probe exit record

| Probe identifier | Exit | Wall seconds |
|---|---:|---:|
| baseline-build | 0 | 1.89 |
| candidate-build | 0 | 3.38 |
| baseline-bench | 0 | 55.59 |
| baseline-render | 0 | 10.47 |
| baseline-pdf | 0 | 22.69 |
| baseline-lists | 0 | 23.73 |
| baseline-transitions | 0 | 47.4 |
| candidate-bench | 0 | 59.74 |
| candidate-render | 0 | 11.78 |
| candidate-pdf | 0 | 27.84 |
| candidate-lists | 0 | 29.05 |
| candidate-transitions | 0 | 17.24 |
| candidate-fonts | 0 | 13.59 |
| candidate-restart | 0 | 16.39 |
| candidate-upgrade | 0 | 28.43 |
| 549dd40-bench | 0 | 100.4 |
| 549dd40-render | 0 | 22.2 |
| 549dd40-pdf | 0 | 23.3 |
| 549dd40-lists | 0 | 33.9 |
| 549dd40-transitions | 0 | 10.9 |
| 549dd40-fonts | 0 | 6.0 |
| f6da48a-pdf-lifecycle | 0 | 13.1 |
| f6da48a-confirmed-actions | 0 | 32.6 |
| f6da48a-list-perf | 0 | 38.8 |
| 549dd40-pdf-lifecycle | 1 | 11.1 |
| 96d02cd-pdf-lifecycle | 0 | 17.2 |
| 549dd40-pdf-lifecycle-retry | 1 | 12.4 |
