# One task, one timer, two devices

**Developer C · 18 December 2026 · Provisional · 0/24 installed cases certified**

Base `cf79115bfe23bd236dc0c1b20f0ce9a7b5605c88` · tested app code `da476ba71313f95920eeab2c69f2ee13b24bb8a0` · [feature diff](https://github.com/gaganaweerakoon/StudyFlow/compare/cf79115bfe23bd236dc0c1b20f0ce9a7b5605c88...da476ba71313f95920eeab2c69f2ee13b24bb8a0).

Windows Offline still strips synchronization. Leave it independently usable without network access or an account. The only connected path here is a separate development build. **Open release decision** — decide whether to ship a separate connected edition or authorize a reviewed change to the distribution. Keep the current channel intact in the meantime. Hold mobile expansion for the installed round trip.

## What ran

| Boundary | Observation | Still to prove |
| --- | --- | --- |
| Two native Node SQLite files and real TCP on 127.0.0.1 | Signed enrollment, encrypted pair and resume, offline creation, PC rename, phone completion. After host acceptance the reply was dropped. One pending change survived. Both stores reopened and reconciled twice to one task at revision 3, one completion, one derived M1, one block and zero pending. Separate divergent titles survived restart and explicitly choosing the PC draft converged. | Physical network, installed clients, actual goal integration and Calendar provider count. M1 is a projection linked to task ID `motion`. No provider was invoked. |
| Failure and access tests | Process exit between SQLite mutation and receipt rolled back. A retried nonce had one effect. A failed finish retained its intent. Two independent restores recovered the run. Wrong store key, device, signing key, stale session, expired credential and revoked peer failed. Pending work remained local. | Kill Android mid-transaction and Windows mid-write. Validate protected-key recovery and sign-out on both installed devices. |
| Chromium, desktop and 360 × 640 phone | Built controls through the ordinary entry modules with external fonts removed for offline startup, a simulated phone bridge and real host. A failed plan write showed an error without a success message. Reload and retry left exactly one subject, task and block. Lost-reply control, two reconnects, revoke and sign-out passed. | Real device exchange, Android Keystore under revocation, Windows Tauri and WebView2. |
| Colombo interval and achievements | 12 Dec 23:50 to 13 Dec 00:20, paused 00:00–00:05. One completed run contributed 600 then 900 seconds. The 90-minute plan added zero. Seven prior eligible runs plus the settled phone run yielded one Bronze grant per test store with the same key, even with repeated history and reconnect. | **All A decisions remain pending.** This uses A's candidate code at `e5b504aa91740f56e899c1659c10eb433fda58a6`. It establishes fixture compatibility only. |
| Kotlin/JVM | 8 desktop interval cases and 21 receipts matched, including the 600/900 split. Pair and resume matched Node frames, preserved pins and rejected cross-session ciphertexts. | Android runtime and physical exchange. |

**Emulator result · blocked before local capture.** Android 15 API 35 x86_64, `Android/sdk_phone64_x86_64/emu64x:15/AE3A.240806.019/12368160:userdebug/test-keys`, software emulation without KVM. WebView reported 124.0.6367.219 on this image. The original APK installed and Android logged MainActivity display, but UI inspection timed out. A separate Chromium test confirmed a pending remote stylesheet delayed startup. After removing the font links from the pilot builds, Chromium opened with no font requests. On a fresh emulator the rebuilt APK and instrumented test both installed. The create stage returned `FAIL` at **Connect devices · Test** with `WebView timeout` after waiting 120 seconds for a JavaScript callback. No local capture was confirmed. A subsequent force-stop and reopen cannot establish recovery without the first save. The cause of the WebView timeout is unresolved. Repeat on a supported physical test phone or accelerated emulator with WebView logs. The test APK SHA-256 was `655a21ba67af430ebedb9b78ea5ac55c576ec6f5e5fa9e7c36f36a107f63a29f`.

## Isolated build and device runbook

Use a disposable Windows OS profile, a clean Android test profile and synthetic data only. Install repository dependencies and use Node 24, JDK 17, Gradle 8.11.1, SDK 35, a current WebView and the repository's Tauri development prerequisites. Do not run Offline preparation in this checkout. Do not run the installer workflow. No release or updater artifacts are needed.

From the repository root in a private Windows PowerShell session, generate a fresh secret once for the disposable store. Retain the same value securely across restarts. Do not put it in source, screenshots, logs or a message.

```powershell
$env:STUDYFLOW_TEST_KEY = node -p "require('node:crypto').randomBytes(32).toString('hex')"
node dev/connected/build.mjs windows
.\node_modules\.bin\tauri.cmd dev --config dev/connected/tauri.dev.json
```

The config runs `node --import tsx dev/connected/windows.mjs` on loopback port 31479. The development host uses a separate Node SQLite store in `~/.studyflow-connected-c/pilot-c.sqlite`. The panel loads from `src/main.tsx`. This does not wire the shipping Rust account repository. The desktop command endpoint checks its host, origin and a random local console code. The LAN listener starts only after operator approval.

Build Android separately. Inspect the package and signer before installation. If the pilot ID already exists, preserve its data and use another clean test profile. Never replace an existing app.

```sh
node dev/connected/build.mjs android
gradle -p android -PconnectedPilot=true :app:assembleDebug
apk=android/app/build/outputs/apk/debug/app-debug.apk
aapt dump badging "$apk"
apksigner verify --print-certs "$apk"
adb shell pm list packages io.github.gaganaweerakoon.studyflow
adb install --no-streaming "$apk"
```

The normal Android entry is `android/web/entry.tsx`. Only the isolated debug ID enables the test interface. The connected Gradle option disables release builds. The panel is a separate test workspace on each platform. It never imports an existing user's local profile.

1. **Start disconnected.** Confirm ordinary standalone use without an account or network. Open **Connect devices · Test** on Android. Create the Physics task and plan, start the subject timer, take a break, resume and finish. For the exact overnight case use Colombo time as above and record actual timestamps. Check the saved state after force-stop and reopen. Retry an interrupted block with **Finish saving the 90 min plan**. If the boot ID changes or the clock jumps, keep the original record for review. The pilot cannot repair that timer automatically.
2. **Enroll on a trusted private LAN.** On Windows open the test panel with the local console code. Expand **Test enrollment and reconnect** on both devices. Verify and enter the full public phone key from its display and the PC's private IPv4. Approve the key. Transfer the setup JSON privately to the phone, verify its origin and connect. Independently compare both codes and confirm only if they match. Reject a mismatch. Do not record setup secrets. The phone signs a fresh challenge. The broker binds the device to `demo-studyflow/studentC/journey1` and checks the registered key. Neither an invitation nor Calendar access grants write authority.
3. **Share deliberately.** Select **Share this test profile’s prior study changes** on Android. Select **Check for changes** on phone then PC. Rename on Windows, check on PC then phone and verify the same task. Arm **Simulate lost completion reply** on the phone, complete the task and check for changes. Capture one pending operation and verify PC acceptance in the pair journal. Force-stop Android and exit the Tauri app and host.
4. **Reopen twice.** Keep the original Windows store key and Android app data. Reopen both, repeat host approval with the same phone identity, transfer the fresh setup and resume the existing pair. Check phone then PC. Repeat the restart and reconnect. Compare stable IDs, revisions, counts, timer splits and last confirmed time against the first row above. Verify one planner occurrence and inspect the authorized Calendar test queue separately. A single plan alone cannot certify provider deduplication.
5. **Separate conflict and access checks.** Edit the title independently on both sides before syncing either. Sync PC then phone. Restart, verify both drafts and explicitly resolve. Check a new pending edit survives sign-out and reauthentication. Test idle disconnect, expiry, hotspot address change and a substituted identity. Revoke last. Verify the active link closes and the same revoked key cannot reopen after a restart. Never clear the queue to recover connectivity.
6. **Record evidence.** Capture Windows build, WebView2 version, Android device, OS build fingerprint and WebView, both build SHAs, package ID, code and certificate digest, transport, redacted operation IDs, revisions, counts, timestamps, expected and observed results before and after each fault. Separate emulator observations from installed-device evidence. No real Windows build, physical Android version or installed transport result was available for this report.

The broker issues credentials expiring 15 minutes after listener creation. Restart the listener and repeat verification after expiry. Local work in this single synthetic device profile remains available offline. Reopening the profile does not authorize exchange. Sign-out closes the session, and Windows must restart its development host to open a new one. Revocation persists in the PC store and blocks that identity. Preserve pending records for authorized recovery. A production account lock, offline grace policy and re-enrollment after key loss remain outside this test. Scope the test to study operations. Keep notes, attachments, private approvals, backups and credentials off the study transport.

### Repeat the Android-only persistence check

Use a fresh, disposable pilot profile and the **same disposable Android debug keystore** that signed the app. The separate [instrumentation test](device-test/Probe.java) launches the packaged MainActivity and clicks the rendered WebView buttons. It has no test storage or substitute bridge. Its APK targets only the connected pilot. Use absolute SDK and debug keystore paths with JDK 17 and build-tools 35.0.0. Verify both certificate fingerprints before installation. Do not use a distribution signing key.

```sh
export PILOT_DEBUG_KEYSTORE=/path/to/disposable/debug.keystore
bash dev/connected/device-test/build.sh
adb install --no-streaming android/build/pilot-probe.apk
adb shell am instrument -w -e stage create dev.journey.test/.Probe
adb shell am force-stop io.github.gaganaweerakoon.studyflow.connectedpilot
adb shell am instrument -w -e stage reopen dev.journey.test/.Probe
```

Require two explicit PASS results and the same active seconds. Both stages check the Physics task, 90-minute plan, one milestone, nonzero timer, five local-only operations including completion and zero queued network changes. This is a short offline run. The exact overnight case is separate.

## Android identity evidence

Both archived Actions APKs reported `io.github.gaganaweerakoon.studyflow.preview`, code 2, version `2.0.0-rc.1-preview`. Verified archive digests and inspected APKs with `aapt dump badging`, `apksigner verify --print-certs` and SHA-256. They have different signer certificates. Neither proves the lineage of the app installed by a particular user.

| Artifact | APK SHA-256 | Signer certificate SHA-256 |
| --- | --- | --- |
| 15913351060 · 5 Dec · `25a67fa0c5912cc72378ccb02daee921a4c9fb75` | `f7d587684108a4618a0edc12733dd3bba335a7d57a62a5ea2f50705efe4c3e6b` | `8d432e94d62c1cba7457dfb1a78f994ae284b68260a2e37a37eeea54272046f6` |
| 15290338250 · 29 Nov · `ff0113aa5de0f736c63074291cdb37308663789e` | `e138b4dcb7478f29fd05cbbc8ec1f13564985a59666151a6433e84585c2f824d` | `a3083d88a2f829520706c2a95d95548f5930e48f8265700c2eabcdd44995a448` |
| Local debug pilot · `da476ba` | `6a204b9f9d302051d3da44c2ba03c5598f836394e8cb54f5f84b9ce084cafd1f` | `6dde7139dc509343ccb329cbf791a17528879f04f513e5e2b88e52067a9e5858` |

The isolated ID is `io.github.gaganaweerakoon.studyflow.connectedpilot`, code 5, version `2.0.0-rc.1-preview`, min API 26, target 35. The ordinary debug build remains `.mobilepreview4`, code 5. No version changes. Select no in-place upgrade until the actual distribution APK, installed package details, signing lineage and a tested recovery path agree. Do not uninstall a user's app to bypass a signature mismatch.

## Handoff and migration order

| Owner | Input and required behavior | Executable reference |
| --- | --- | --- |
| C · device and sync | Windows keeps active timer control. The existing companion saves competing originals to a pairing-scoped review archive before queue retirement. A failed archive write leaves the queue. Legacy durations lack break timestamps, so keep them for review. For exact intervals, retain both originals and count only non-overlapping active segments. The overlapping segment stays visible and uncredited. No automatic adjudication. | [Companion test](../../src/companion/offlineFocusOwnership.test.ts), [journey](journey.test.mjs) |
| A · all decisions pending | From a confirmed replica revision, consume `achievementInput` with scoped history, accepted phone IDs and pending IDs. Reject stale snapshots. Exclude affected runs from grants while any part is disputed. A owns eligibility, rules, grant identity, historical policy and schema approval. | [Fixture](bronze-fixture.mjs), [adapter](handshake.mjs) |
| B · Pip | After verified A ledger settlement, supply the canonical event and `presented` or `dismissed` to `recordDelivery`. The encrypted per-device receipt uses project, owner, workspace and A's exact `grant_key`. Repeats, dismissal replay, historical events and foreign scopes cannot trigger a new presentation. B owns UI policy and cross-device delivery coordination. | [Receipt and checkpoint tests](integration.test.mjs) |
| D · updater and integration | Hold the native writer freeze through backup, verification and handoff. Call `acceptCheckpoint` with matching scope, epoch, revision, durable pending count, schema, digest and a verified target-readable restore. It validates the supplied receipt. D still supplies the real freeze and installer integration. | [Checkpoint adapter](handshake.mjs), [restore tests](integration.test.mjs) |
| E · shell | Consume `status()` for independent or linked mode, channel state, pending and local-only counts, paused reason, last confirmed timestamp, competing intervals and task reviews. A prior confirmation does not imply current connectivity. Detect a lost transport on the next exchange. Use explicit share and conflict choices. Keep permanent shell wiring under E's ownership. | [Test panel](Panel.jsx), [mounted test](mounted.mjs) |

Proposed sequence for review before any production migration

1. D freezes writers and flushes. C records the owner, session epoch, version, revision, queue count, receipts and backup digest. Restore to an isolated target and verify authenticated reads and record counts before touching the original. Keep key access separate from backup bytes.
2. C owns the additive replica, peer, timer, confirmation and receipt storage. The pilot initializes its own SQLite v1 `pilot` and `receipts` tables. Writes use expected revision and a nonce receipt in one transaction. Body encryption binds device, slot and revision. Android uses Keystore. Windows uses the operator-supplied key. The legacy companion archive stays separate. No existing account schema is migrated here.
3. Require compatible protocol and schema before exchanging changes. This pilot supports v1. Pause on an unsupported version, preserve unknown data and pending operations, and retain standalone access where readable. Never down-convert an unknown journal or silently initialize over it. Older clients stay on their compatible store. Do not enable new writes while a rollback reader cannot preserve them.
4. After C's verified restore, A may add a versioned ledger once approved. Then B may add delivery records against settled grants. D validates rollback compatibility and coordinates the integration checklist before E enables any permanent navigation. No changes to A, B, D or E branches.
5. **Recovery** — stop the host and keep both original stores and key access. Reopen the same scoped profile, inspect pending and review counts, retry unfinished local writes, then reauthenticate and sync twice. A finishing intent reuses the original operation. Never recreate a completed run by hand. On a corrupt store, unreadable key, schema mismatch or failed restore, isolate the damaged copy and use a verified compatible snapshot in staging. Compare operation IDs, receipts, revision, totals and pending work before switching. Reconcile newer work before rollback. Never overwrite the only current copy or assume a copied Android database carries its Keystore keys. Rollback to the ordinary build leaves the isolated pilot data separate.

## Qualification ledger

[The repository qualification ledger](../../docs/parallel/sync-qualification.md) gives these ranges. The original PRD v1.0 names six **requirements** SYNC-01 through SYNC-06 for envelope, write, read, recovery, conflicts and compatibility. A05 also covers interrupted replay, delayed deletion and long absence. A06 covers hotspot, address change and unpairing with pending work. Those labels do not establish 24 individual installed test definitions. The original case-by-case register was unavailable. Obtain its version and exact steps before assigning individual results. **Every ID remains open.**

| IDs | Installed status | Remaining physical checks in the documented area |
| --- | --- | --- |
| SYNC-01–06 | 0/6 | Verify bidirectional task operations, links, persistence, edits, reopening, deletion and planner behavior on both installations. |
| SYNC-07–11 | 0/5 | Recover offline drafts and conflicting edits after process death. Confirm one explicit decision and reject stale callbacks. |
| SYNC-12–13 | 0/2 | Drop accepted replies, restart and replay twice. Inspect durable receipts and counts. |
| SYNC-14 | 0/1 | Pair and resume on a private hotspot, change addresses and unpair with work pending. |
| SYNC-15–17 | 0/3 | Verify midnight, breaks, Windows control and preservation of legitimate phone time in the installed views. |
| SYNC-18–20 | 0/3 | Test account boundaries, expiry, version mismatch, sign-out and revocation including restored sessions. |
| SYNC-21–22 | 0/2 | Inspect redacted network and Calendar queue evidence, verify exclusion of private data and count provider events in an authorized test. |
| SYNC-23–24 | 0/2 | Kill during each native write, migrate a disposable profile, restore twice and compare with the verified checkpoint. |

## Reproduction and change list

Linux development checks used Node 24.24.0, TypeScript 7.0.2 and Vite 8.4.4 with a local dependency cache. The checks below ran against the tested code or its unchanged inputs. Set `STUDYFLOW_A_ROOT` to a separate read-only fixture root at `../reference` with A's `src/achievements/deepFocus.ts` and `ledger.ts` from the revision above and the shared `src/study/intervals.ts`. The optional grant checks run only with that variable. Set `PIP_DRIVER` to the Playwright package path and `PIP_CHROMIUM` to the Chromium executable.

```sh
node_modules/.bin/tsc --noEmit
STUDYFLOW_A_ROOT=../reference node --import tsx --test dev/connected/*.test.mjs src/sync/*.test.mjs src/sync/lan/*.test.mjs server/paired/*.test.mjs server/auth/*.test.mjs server/sync/quota.test.mjs src/account/*.test.ts src/mobile/*.test.ts src/companion/*.test.ts src/integrations/googleCalendar/*.test.ts contracts/sync/structured-v2/validate.test.mjs
node dev/connected/build.mjs android
node dev/connected/build.mjs windows
node --import tsx dev/connected/mounted.mjs
bash .github/scripts/mounted-studyflow-smoke.sh
gradle --no-daemon -p android --max-workers=4 --offline -PconnectedPilot=true :app:assembleDebug
```

Typecheck passed. The merged Tauri development config passed the installed CLI's JSON schema and explicit checks for the isolated identifier, disabled bundling and empty updater endpoints. 175/175 tests passed with zero skips, including both A fixture executions. Both web builds, the connected debug APK, the mounted pilot and 6/6 smoke groups passed. Vite warned about chunk sizes and ineffective dynamic imports. The ordinary debug comparison used a separate clean tree at `f88db0e`, `node_modules/.bin/vite build --config vite.android.config.ts` and `gradle --offline -p android :app:assembleDebug`. It contained no pilot web assets.

In a separate disposable archive of `69a5e79` with dependencies available, the following passed, including 20/20 release tests. The final search returned no matches.

```sh
STUDYFLOW_DISPOSABLE=1 node offline/prepare.mjs
node offline/pip-check.mjs
node --import tsx --test tests/studyflow-release.test.ts
node_modules/.bin/vite build
! grep -RlE 'StudyFlowTestDevice|/pilot-command|connectedpilot' dist
```

For the JVM replay use JDK 21, Kotlin compiler 2.1.20 and kotlinx-serialization core and JSON 1.8.1. With the compiler, standard library and dependencies on `CP`, the equivalent commands are

```sh
node --import tsx tests/android-pilot/desktopCases.mjs > cases.json
node contracts/sync/lan-v1/client-frames.mjs > reverse.json
java -cp "$CP" org.jetbrains.kotlin.cli.jvm.K2JVMCompiler -no-stdlib -no-reflect -cp "$CP" tests/android-pilot/*.kt contracts/sync/lan-v1/LanJvmVectorReview.kt -d tests.jar
java -cp "tests.jar:$CP" ReplayKt cases.json
java -cp "tests.jar:$CP" LanJvmVectorReviewKt contracts/sync/lan-v1/vectors.json reverse.json
```

| Commit | Files changed |
| --- | --- |
| `ba8ca68` | `src/companion/offlineFocus.ts`, `src/companion/offlineFocusOwnership.test.ts`, `src/mobile/CompanionContext.tsx`, `src/mobile/PhoneTools.tsx` |
| `4026895` | Under `dev/connected/` added `broker.mjs`, `client.mjs`, `store.mjs`, `study.mjs`, `journey.test.mjs` |
| `f88db0e` | `android/app/build.gradle`, debug `PilotBridge.kt` in the connected source set, `MainActivity.kt` and the development files `Panel.jsx`, `panel.css`, `build.mjs`, `android.mjs`, `windows.mjs`, `tauri.dev.json`, `mounted.mjs`, `client.mjs`, `study.mjs` |
| `5a4ff69` | `handshake.mjs`, `bronze-fixture.mjs`, `integration.test.mjs`, `journey.test.mjs` |
| `69a5e79` | `Panel.jsx`, `mounted.mjs`, `study.mjs` for interrupted plan recovery and Colombo dates |
| `da476ba` | `build.mjs`, `mounted.mjs` to remove a startup dependency on remote stylesheets from both pilot builds and test stalled requests |
| `5bfecaf` | Test-only `dev/connected/device-test/AndroidManifest.xml`, `Probe.java` and `build.sh` |
| Handoff | `dev/connected/README.md` |
