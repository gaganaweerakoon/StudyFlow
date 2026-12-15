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

## Release matrix

Every row remains blocked for release until the corresponding client path is exercised on installed devices. Lower-level observations use synthetic owners and disposable data.

| Cases | Release status | Evidence and gap |
| --- | --- | --- |
| SYNC-01–06 | Blocked | The encrypted peer test converged. Ordinary standalone phone tasks lack verified workspace and subject bindings. No installed round trip. |
| SYNC-07–11 | Blocked | Reconstructed replicas, compare-and-swap failures, foreground cancellation, stale callbacks and conflicting drafts exercised. Need both installed stores and a user-visible conflict decision. |
| SYNC-12–13 | Blocked | Duplicate and three dropped responses tested through peer frames and separately through native SQLite with the named Firebase emulator. Need installed retries. |
| SYNC-14 | Blocked | JVM pair and resume vectors, authenticated frames and native companion TLS tested separately. No real hotspot exchange. |
| SYNC-15–17 | Blocked | Mounted Focus transfer and actual-second credit tests passed. Interval-backed midnight calculations tested. Legacy timer records lack individual pause timestamps. |
| SYNC-18–20 | Blocked | Session, enrollment, revocation and version tests passed below the installed boundary. Need both platforms to invalidate active and restored credentials. |
| SYNC-21–22 | Blocked | Calendar queue, synthetic bridge, field projection and exclusion checks passed. No live provider or installed packet inspection. |
| SYNC-23–24 | Blocked | Native recovery and interrupted-write checks passed. Installed migration, restore and kill/restart remain outstanding. |

## Authorization boundary

The default Windows bootstrap still opens its local v1 store. A verified native unlock, reviewed migration, enrolled device signer, authorized transport and owner-bound replica port are prerequisites for the optional binding. The Android companion's QR and Calendar credentials do not authorize structured workspace writes. Its standalone plan is local. No broad replication of the legacy workspace, raw attachments, private approvals or backups is enabled.

The approved cloud exchange currently runs against demo emulators. Production membership issuance and a reviewed credential broker remain prerequisites. Structured v2 stays disabled pending negotiated schema support, owner-bound atomic projection and client parity. No production service or real account was used. Keep #52, #30 and #43 open.

## Local verification

- 823 Node tests passed across tracked TypeScript and MJS suites, excluding the separately run Firebase emulator test. This includes the authenticated peer exchange. The browser account test used a disposable fake IndexedDB.
- Three fresh demo-project emulator checks passed for authorization and named database rules, signed enrollment, and SQLite replay across lost responses. The replay used a synthetic native example.
- 28 Rust tests passed across storage, sync-store, sync-keys, local-companion and assistant. One child-process crash fixture is ignored as a direct test.
- TypeScript, production Vite and Android web builds passed. All five suites in `.github/scripts/mounted-studyflow-smoke.sh` passed using Chromium and local fonts. These use test bridges.
- Gradle assembled the debug preview with a verified APK v2 signature. The unit test task had no sources. Separate Kotlin/JVM pair and resume checks passed, including negative encrypted frames. No installed or CI pass is claimed here.

Check the exact delivery SHA in Actions and repeat installed qualification before release. Packaging alone cannot clear this gate.
