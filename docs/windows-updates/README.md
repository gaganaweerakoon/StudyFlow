# Smaller updates for StudyFlow Offline on Windows

**2.5.0 is the proposed first full installation of the engine.** Clients through 2.4.1 still need the signed installer. The installed 2.5.0 executable becomes the first eligible baseline without any additional download. A subsequent release can offer a direct patch to that exact build. No production version has been published as part of this work.

[UI audit and examples](audit.md) · [Raw benchmark results](measurements.csv) · [Tracking issue](https://github.com/gaganaweerakoon/StudyFlow/issues/165)

## What the measurements show

Each row uses actual Windows x64 release files, with the installer and its original version-bound signature checked against StudyFlow's public key. Each reconstructed executable matched the extracted target byte for byte. Old clients have no engine, so these are reproducible comparisons of payloads, not observed traffic from installed clients.

| Versions | Change in the release | Full installer, bytes | Patch to NSIS, bytes | Patch to app, bytes | Saved vs full |
|---|---|---:|---:|---:|---:|
| 2.2.6 → 2.2.7 | Break state fix | 9,965,536 | 9,956,870 | 1,598,611 | 84.0% |
| 2.2.7 → 2.3.0 | Features and native Windows changes | 10,158,334 | 10,151,935 | 3,077,322 | 69.7% |
| 2.3.0 → 2.4.0 | UI, Rust and dependency changes | 10,305,391 | 10,299,107 | 3,137,755 | 69.6% |
| 2.4.0 → 2.4.1 | Pip send fix | 10,299,839 | 10,292,162 | 1,375,618 | 86.6% |
| 2.2.6 → 2.4.1 | Multiple skipped releases | 10,299,839 | 10,292,616 | 3,263,626 | 68.3% |

Savings use exact asset lengths and exclude HTTP headers and the common feed check. The app formats sizes in powers of 1024. The latest pair also produced a 1,850,266-byte zstd patch at level 15. The [earlier xdelta experiment](../../tests/windows-updater/README.md) recovered less than 1% on compressed installers. BSDIFF40 on the installed binary performed best here. Generation took 10.74–15.37 seconds and independent Python reconstruction took 0.20–0.32 seconds per app pair on the test host. Release changes overlap, so these times and sizes do not isolate the cost of one dependency. The synthetic install test also covers a small appended UI change.

## How release automation works

1. The existing Windows workflow builds the signed full NSIS installer and verifies its version, URL, checksum and signature. The clean runner installs it and compares the installed image with the build, allowing Tauri's NSIS marker substitution. The installed bytes are the canonical target.
2. `offline/delta.py` selects the five most recent earlier stable releases of the same major in the latest 60 public release records. It ignores legacy feeds without enrollment. For each enrolled baseline it authenticates the old installer and signed manifest before extracting the image with 7-Zip. The previous target hash must match. The client never fetches an old installer.
3. A changed bundle configuration or NSIS hook invalidates the old layout. External resources or sidecars disable v1 deltas. Only issue compatible patches for updates that can replace one executable and still open the workspace on rollback. Require an installer transition for incompatible data migrations or installation changes. Change the layout or format before shipping such a transition.
4. The hash-pinned Windows CPython 3.12 wheel for bsdiff4 builds direct patches. Each is independently applied and compared with the intended bytes. The release omits patches over 24 MiB or above 70% of the installer. The maximum supported installer or executable size is 96 MiB.
5. The Tauri CLI signs the exact compact JSON plan with the release version as a trusted comment. The normal latest.json still contains the legacy platform URL, size and detached signature. An optional studyflow_delta envelope adds the exact manifest string and its signature. The signed plan binds the product, architecture, format, layout, version, full installer signature, download URLs, byte counts and SHA-256 values for each source, patch, installer and target. A second verifier checks the envelope, bytes and SHA256SUMS.txt. The existing artifact upload and gated release include the patch files.
6. No extra release secrets or hosting are needed. Reuse TAURI_SIGNING_PRIVATE_KEY, TAURI_SIGNING_PRIVATE_KEY_PASSWORD and TAURI_SIGNING_PUBLIC_KEY. Keep the configured optional Windows publisher identity separate. Private keys are supplied only to signing and existing key configuration steps. Never use production keys for a rehearsal.

The normal version bump, release guard and migration matrix remain part of release management. For each future version add the previous release's size and SHA-256 pins to tests/windows-updater/releases.json, update the accepted live tag, and extend the legacy upgrade fixtures and matrix. Patch selection and generation are automatic. A source workflow dispatch runs the Windows helper test with throwaway keys. A production rollout still needs a signed candidate, the clean VM and migration jobs, main review, and explicit publication authorization.

## Client trust and recovery

- The Windows Offline x64 client first performs the ordinary Tauri check. It accepts strictly newer stable versions and canonical StudyFlow release URLs. Missing, untrusted, incompatible or inefficient patch metadata leaves the independently signed full installer as an explicit option. Fresh installs, unsupported baselines and major transitions use that path.
- Rust authenticates the plan with the pinned updater key before choosing the exact installed version and SHA-256. Streaming HTTPS requests enforce byte limits, expected lengths, restricted redirects and a timeout. A failed transfer discards partial bytes. Retrying starts a new request. No silent full download or cached old installer is involved.
- The Rust BSDIFF40 reader bounds output, offsets and control operations. It verifies the patch before decoding, hashes the reconstructed image and rechecks the source before staging. Full downloads use Tauri verification with signed versions required. Settings shows current and next versions, actual sizes, savings, progress, verification, application and restart readiness.
- Restart waits for the focus timer, workspace flush, revision check and verified SQLite backup. The Windows helper uses a unique staging directory on the installation volume. It budgets two copies of the current executable, one new executable and 1 MiB overhead, separate from the database backup. It flushes each file before exit and launches a verified copy of the installed app as the helper.
- The helper starts before singleton registration. It derives fixed paths, rechecks the plan and image digests, retries locked replacements for 30 seconds and uses a same-volume rename. The updated process must acknowledge the main React workspace mount with its PID within 90 seconds and stay alive another two seconds. Failure restores and rechecks the previous executable, relaunches it and signals recovery. Registry display metadata is best effort for the matching current-user installation.
- Rollback leaves user data alone. The previous database backup remains in the StudyFlow Backups safety directory. Old staging files are cleared after success or recovery. A locked helper can be removed by a later launch. Ambiguous interrupted stages containing the rollback image are retained. A simultaneous power loss or forced helper termination can prevent automatic recovery. In that case use the signed full installer and keep the safety backup.

## Reproduction

Use the locked Node and Rust dependencies. For historical data place the five approved setup assets in a scratch directory under their version names, e.g. 2.4.1.nsis. The measurement script checks the repository pins before extracting anything. Use Python 3.12 with bsdiff4 1.4.4 and 7z on PATH. The pinned requirements file is specific to the Windows x64 wheel.

```sh
cargo test --locked --manifest-path src-tauri/Cargo.toml -p studyflow-delta
python -B tests/windows-updater/measure.py "$BENCH"
python -B tests/windows-updater/rehearse.py "$BENCH"
python -B tests/windows-updater/pipeline.py "$BENCH"
```

The pipeline rehearsal substitutes an isolated release catalog and ephemeral keys, and exercises both enrollment and direct patch generation on the 2.4.0 and 2.4.1 installers. It never runs historical executables. The other rehearsal uses a compiled helper with a populated disposable SQLite workspace and backup for success and failed startup. It checks forged metadata, truncated and modified patches, wrong sources, replay and reconstructed bytes. Unit tests cover major versions, invalid architecture, minimum savings, insufficient budget and changed staged files. The browser test interrupts a request and asserts that the full download waits for a separate click.

**Remaining validation** includes a real production-signed 2.5.0 upgrade and a subsequent published delta, actual disk exhaustion and power loss, managed Windows permissions, antivirus locks and real provider networking. Synthetic launch, low-space arithmetic and simulated IPC exercise these boundaries only in part. Deployment remains gated.
