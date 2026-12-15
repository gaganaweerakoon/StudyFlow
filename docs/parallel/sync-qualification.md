# Cross-device synchronization • qualification ledger

15 December 2026 · **Release blocked** · Baseline `35a5ab3740201ae35ff0aea164c5a0320d7a6e36`

## Integrated and exercised

- `cd8dc037` rejects foreign review drafts, missing or duplicated pending IDs, and mismatched durable receipts before replay.
- `fe3ad6d1` fences periodic Windows publication and pairing invitations against the saved snapshot. A skipped save cannot acknowledge the phone's last copy.
- `f8751479` coalesces Android reconnect and foreground wakeups across an outstanding companion request. Pairing feedback checks Focus readiness.
- `d8e8453f` starts the existing replica after verified desktop workspace loading when the enrolled host supplies its capabilities. Backgrounding cancels pending transport. Sign-out invalidates the listeners.
- `46296ea9` preserves active seconds on completed phone imports. An empty completion cannot earn a receipt. No pause times are inferred.
- `563cafb5` exercises current Settings, Calendar acknowledgements, late callbacks, pair isolation and reconnect in the mounted test suite.
- `b14e01c7` exercises ten accepted changes through two authenticated replica endpoints. It tests both task directions, offline reconstruction, lost replies, one moved weekly occurrence, edits and replay after deletion.

## Follow-up from 4b731fa3

- `51e57de0` keeps short phone runs, stops local switching on failed completion writes, and recovers from interruption between completion, timer retirement and acknowledgement. It preserves unreadable queue bytes.
- `0399ef33` registers narrow Windows replica commands on the active native account repository. The owner and device checks, expected revision and operation receipt apply to the journal and outbox together.
- `8fd3f4a8` gives the enrolled desktop Tasks and phone Today views shared subject and task controls, pending counts and explicit task review. The same transaction checks the route generation, including after a compare-and-swap retry.
- `62b23e6c` checks membership under the registry write lock. An interrupted reservation cannot open via a local profile. The known workspace entry point consumes a verified device issuance and checks its epoch. [Windows storage](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/49457233913) and [mounted Notes](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/49457233934) passed for this revision.
- `ce393c3d` mounts the Android companion itself in the browser test. Both views read the same recorded interval projection and can schedule or move individual planned slots. The Colombo case split 600 and 900 active seconds across midnight after subtracting a break. A 90-minute plan added zero actual seconds. Overlap requires review.

- `37f7c218` extends the mounted test. An offline edit on each screen survives reload, conflicting titles appear side by side, and the phone explicitly accepts the desktop draft. Three consecutive responses are discarded after the host accepts the same change. The phone retains the pending operation, reloads, and converges on nine unique operations. This commit changes test code only.

[Source checks for the build revision](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/49457474717) passed both jobs. The mounted test uses two Chromium contexts with test-issued identities, host-side disposable stores, encrypted peer frames and simulated link changes. It verifies the application controls with explicitly supplied capabilities. It does not exercise a device discovery socket, Android Keystore or a native Windows installation.

## Release matrix

Every row remains blocked for release until the corresponding client path is exercised on installed devices. Lower-level observations use synthetic owners and disposable data.

| Cases | Release status | Evidence and gap |
| --- | --- | --- |
| SYNC-01–06 | Blocked | The mounted test covered both task directions, completion, reopening, renaming and deletion. The separate encrypted replica test moved one weekly occurrence. Ordinary standalone phone tasks lack verified workspace and subject bindings. No installed round trip. |
| SYNC-07–11 | Blocked | Reconstructed replicas, compare-and-swap failures, foreground cancellation, stale callbacks and conflicting drafts exercised. Both views recovered offline drafts and a conflict decision in Chromium. Both installed stores and a conflict decision after device restart remain outstanding. |
| SYNC-12–13 | Blocked | Duplicate and three dropped responses tested through mounted peer frames and separately through native SQLite with the named Firebase emulator. Need installed retries. |
| SYNC-14 | Blocked | JVM pair and resume vectors, authenticated frames and native companion TLS tested separately. No real hotspot exchange. |
| SYNC-15–17 | Blocked | Mounted Focus transfer and actual-second credit tests passed. Interval-backed midnight calculations tested. Legacy timer records lack individual pause timestamps. |
| SYNC-18–20 | Blocked | Session, enrollment, revocation and version tests passed below the installed boundary. Need both platforms to invalidate active and restored credentials. |
| SYNC-21–22 | Blocked | Calendar queue, synthetic bridge, field projection and exclusion checks passed. No live provider or installed packet inspection. |
| SYNC-23–24 | Blocked | Native recovery and interrupted-write checks passed. Installed migration, restore and kill/restart remain outstanding. |

## Authorization boundary

The default Windows bootstrap still opens its local v1 store. The enrolled host can use the native replica port. The shipping bootstrap still lacks the trusted broker, account unlock, reviewed migration and verified transport wiring needed to enter that host. The Android companion's QR and Calendar credentials do not authorize structured workspace writes. The Android entry point still lacks a native verified account, device signer, persistent replica port and live peer or cloud transport. Its standalone plan is local. No broad replication of the legacy workspace, raw attachments, private approvals or backups is enabled.

The approved cloud exchange currently runs against demo emulators. Production membership issuance and a reviewed credential broker remain prerequisites. Structured v2 stays disabled pending negotiated schema support, owner-bound atomic projection and client parity. No production service or real account was used. Keep #52, #30 and #43 open.

## Local verification

- 826 Node tests passed across tracked TypeScript and MJS suites, excluding the separately run Firebase emulator test. This includes the authenticated peer exchange. The browser account test used a disposable fake IndexedDB.
- Three fresh demo-project emulator checks passed for authorization and named database rules, signed enrollment, and SQLite replay across lost responses. The replay used a synthetic native example.
- 30 Rust tests passed across storage, sync-store, sync-keys, local-companion and assistant. One child-process crash fixture is ignored as a direct test.
- TypeScript, production Vite and Android web builds passed. All six suites in `.github/scripts/mounted-studyflow-smoke.sh` passed using Chromium and local fonts. These use test bridges.
- Gradle assembled the debug preview with a verified APK v2 signature. The unit test task had no sources. Separate Kotlin/JVM pair and resume checks passed, including negative encrypted frames. No installed pass is claimed here.

A separate Linux harness compiled the actual Windows account boundary against a synthetic identity and in-memory vault. Its private SQLite switch test passed, including denial of replica IPC to an ordinary local handle.

## Private build evidence

Both packages were built from the application tree at `ce393c3dc514b8455d6d57163c03461cc6186ecb`. Binaries stay outside GitHub.

| Candidate | SHA-256 |
| --- | --- |
| Unsigned x64 NSIS setup, GNU cross-build | `bf0f25728c2da59be5e59c40d230b1da5b4fcd86f0996082c204b4b4d978de82` |
| Android preview debug APK, v2 signature verified | `e8048161322591528a561067087b8cd0336e8108d10ea9327091fc136b6342bf` |

Windows inspection confirmed the x64 executable embeds the current frontend. No Windows desktop was available. The manual installer workflow has no dispatch operation in the available GitHub connection and the cloud browser was signed out.

The Android 15 software emulator has no hardware acceleration here. One retry ended during boot. Another reached boot completion, then Android’s package service died during streamed installation. The prior build’s launch timeouts and these failed attempts do not establish usable startup. A clean non-streaming retry and any new evidence belong in #52.

Check the exact delivery SHA in Actions and repeat installed qualification before release. Packaging alone cannot clear this gate.
