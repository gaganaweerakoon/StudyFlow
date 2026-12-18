# Windows updater experiment · 18 December 2026

**Decision — defer installer deltas.** The signed full NSIS path stays unchanged. No application, CI, signing settings, cache hooks, versions or data schemas changed. The differential requirement stays open. Assume a full transfer from 2.0.x to 2.1.0. There is no promised first delta.

## Published installers

Base source and v2.0.2 are both cf79115bfe23bd236dc0c1b20f0ce9a7b5605c88. The GitHub release records were published, non-draft, non-prerelease. Each exact asset, latest.json and detached signature matched the GitHub release API sizes and SHA-256 pins in [releases.json](releases.json). Only StudyFlow Offline, stable, windows-x86_64 was tested. All three signature trusted comments carry the expected version. The installed directory is never a base.

| Release | Source SHA | Setup bytes | Setup SHA-256 |
| --- | --- | ---: | --- |
| [2.0.0](https://github.com/gaganaweerakoon/StudyFlow/releases/tag/v2.0.0) | e1ccc6f3e69099138379bac43cfd64c654b2eb8a | 7696140 | a137368d08b1188957b50dac99dc4478310b373e07659ebf2815bcef5a0a56d4 |
| [2.0.1](https://github.com/gaganaweerakoon/StudyFlow/releases/tag/v2.0.1) | d3f012d28ae4afb09bdc68a6c5a7e4af8dfd8958 | 8061106 | cfaf46db249d8380f0e296c475188d7cd3ce2a7f4a1b4e8ec7449d20378a588d |
| [2.0.2](https://github.com/gaganaweerakoon/StudyFlow/releases/tag/v2.0.2) | cf79115bfe23bd236dc0c1b20f0ce9a7b5605c88 | 8072184 | 64b6e07a26199d9f5346c105c270cabe660897a6cbddf37d564ab9a63761be20 |

7-Zip 25.01 listed all three as solid LZMA:23 NSIS with a 52,736-byte stub. Reading studyflow.exe to stdout showed PE machine 0x8664 and the Offline bundle identifier in each. No downloaded executable was launched. The VCDIFF source windows started at zero and spanned only 52,995–52,996 bytes. Almost the entire compressed payload had to be sent again. The 2.0.2 setup is 7.70 MiB. The tag histories include multiple changes, so these are not controlled one-label fixes.

| Pair | Patch bytes | Full HTTP bytes | Diagnostic HTTP bytes | Saving | Warm policy HTTP bytes |
| --- | ---: | ---: | ---: | ---: | ---: |
| 2.0.0 → 2.0.1 | 8008317 | 8062236 | 8010367 | 0.64336% | 8063155 |
| 2.0.1 → 2.0.2 | 8019382 | 8073327 | 8021445 | 0.64263% | 8074246 |
| 2.0.0 → 2.0.2 | 8019384 | 8073327 | 8021447 | 0.64261% | 8074246 |

The cold path used exactly the full column. All warm decisions skipped the patch at the 30% gate. Each spent 919 extra bytes checking the optional policy. Forced diagnostic reconstruction succeeded 30/30 with exact bytes and Tauri verification. Aggregate forced saving was 0.6429%. Actual warm policy cost 0.0114% extra. The 30% aggregate gate fails.

## Measurement method

Linux x86_64, AMD EPYC 9V74, Python 3.12.16, cryptography 50.0.0, xdelta3 3.0.11, Rust 1.100.1, debug probe. Local pkg-config metadata and linker symlinks were supplied for installed GTK/WebKit runtime libraries because development descriptors were absent. No mock cryptography. The Tauri runtime is a test runtime with the Windows platform selected. The installer is never invoked. No Windows runner or Windows installer workflow was used.

The locked tauri-plugin-updater 2.14.1 archive matched d957abbcb3f9f6c76d22a3a0f012f30880640d0bccb5634d2b12a9937e4c872b. Inspected src/updater.rs lines 688–696, 891–924 and 1893–1967. The probe uses restore_update and verify with the repository public configuration. It rejects a flipped byte and a falsely advertised version on each successful check. An HTTP builder callback panics on any request. The regular install method re-verifies its input in source. Installed handoff through src-tauri/src/updater.rs remains untested. Keep legacy policy unchanged pending installed checks.

One exact base is copied outside the stage in each warm trial. The signed laboratory policy binds context, sizes, versions, manifest hashes, digests, patch format and patch digest. The client fixture already trusts the published release pins independently. Only test metadata and non-executable synthetic fixtures use ephemeral test keys. The clock, replay floor and trusted key are fixture inputs. This does not implement a production metadata authority, rotation, persistent anti-replay state or CDN redirect handling.

Restricted VCDIFF uses default tables, no secondary encoding, no application header, no external codecs, source-only dictionaries, up to four 8 MiB windows and a 16 MiB file cap. A disposable decoder process has 64 MiB address space, an exact output limit, 8 CPU seconds and a 10-second timeout. Whole-output digest, byte comparison and independent signature validation follow. No payload enters the application. A fallback has exactly one independent full attempt. No patch retry. All scratch data is removed with the disposable trial.

[260 trial records](evidence/runs.csv) cover ten repeats per case and path. [Hashes](evidence/hashes.json) bind case IDs to the exact base, target and patches. The real suffixes denote the last components of 2.0.x. HTTP/1.1 over socket pairs counts both directions, headers, actual body lengths, metadata including the inline signature, partial failures and fallback. The real release mirror was acquired separately. Counts exclude TLS, DNS, transport framing, CDN redirects and release preparation. No production network saving is claimed. A cold cache means no retained installer, not a flushed OS page cache. Diagnostic trials deliberately bypass only the savings gate and are excluded from policy totals.

Savings use 100 × (1 − sum(total) / sum(full_wire)). Wall and process-tree CPU are milliseconds from local discovery through target validation, excluding fixture setup and patch generation. Decoder wall includes subprocess startup and wait. Decoder memory is child high-water RSS in KiB, a conservative proxy for additional memory. Zero decoder fields mean skipped. Base and stage are logical file bytes, excluding installation and SQLite space. P95 uses nearest rank. Across 30 real diagnostic decodes P95 was 114.646 ms and 24,448 KiB (23.875 MiB). Both resource targets passed here. Windows measurements remain outstanding.

| Real path across pairs | Per-pair P95 wall range, ms | P95 CPU range, ms | Max stage bytes | Max base bytes |
| --- | ---: | ---: | ---: | ---: |
| Cold full | 655–792 | 616–787 | 8072184 | 0 |
| Warm policy | 624–804 | 611–768 | 8072184 | 8061106 |
| Diagnostic | 1358–1583 | 1240–1513 | 16091568 | 8061106 |

## Synthetic stress cases

One seeded 10 MB base64 stream, LZMA compressed after controlled edits. Offsets and payloads in benchmark.py are assumptions. These are neither packaged builds nor evidence of the upcoming artwork. The two fault paths use the text fixture. Each was weighted as one scenario, without claiming any field failure rate.

| Change | Patch bytes | Diagnostic saving | Warm selection |
| --- | ---: | ---: | --- |
| Text near end | 627868 | 92.26% | Delta |
| Styling | 1625075 | 79.99% | Delta |
| Native-like 4 KiB replacement | 6486926 | 20.19% | Full |
| Dependency-like 1 MiB replacement | 7511999 | 9.74% | Full |
| Appended 3 MiB art surrogate | 3146795 | 72.08% | Delta |

Warm text/style/native median 79.99%. Warm five-case aggregate 50.303%. Across cold, warm, interrupted and tampered paths, 830,456,120 / 1,042,276,860 bytes gave **20.323%** saving. Interrupted then full cost 3.875% extra. Corrupt then full cost 7.737% extra. The real small-change median remains unqualified.

## Reproduction

From this directory on Linux with those dependencies and normal Tauri Linux development libraries, provide a private, read-only mirror containing <version>/latest.json, the named setup and its .sig for all three versions. Run the following in a disposable workspace. The build script checks dependency checksums against the app lock without editing it.

```sh
python3 build-probe.py
python3 -m unittest -v test_lab.py
python3 benchmark.py "$MIRROR" "${CARGO_TARGET_DIR:-probe/target}/debug/studyflow-updater-probe" > /tmp/studyflow-trials.csv
python3 summarize.py /tmp/studyflow-trials.csv /tmp/studyflow-results
python3 summarize.py evidence/runs.csv
cargo fmt --manifest-path probe/Cargo.toml --check
cargo test --locked --manifest-path ../../src-tauri/Cargo.toml -p studyflow-storage
```

24 lab tests passed. Rust storage passed 15 unit and one integration test. One crash-child helper was ignored as a standalone test and exercised by its parent. The targeted updater_backup_preserves_all_documents_and_revisions passed separately. The personal-backup test has no supplied personal fixture. No live data was used.

## Recovery boundary

The SQLite fixture tests backup integrity, owner isolation, deferred Focus, flush failure, pending outbox, changed revision, duplicated requests, interrupted handoff, failed health, incompatible schema, retained edits and two separate restores. It models a single exclusive writer. It does not simulate real Windows power failure or prove NSIS repair. On failure before handoff discard staging and revalidate the original profile. After replacement preserve both databases and the pending queue. Verify backup identity and integrity in isolation. Prefer trusted forward repair if the schema or work changed. Only consider authorized compatible rollback after confirming no newer work would be lost. Never accept a network downgrade. Coordinate recovery with A and C before any installed trial.
