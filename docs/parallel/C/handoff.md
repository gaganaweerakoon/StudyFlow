# C • SYNC-01 v1

Base 2fe99d2f4a6302def136004b156d6fd71ef798d3. SF-C-001 introduces
[one shared trace](../../../contracts/sync/v1/pilot.json) and
[encoding](../../../contracts/sync/v1/README.md). Node 24 from repository root
runs `node --test src/sync/*.test.mjs`. No production route is enabled.

- A and Neon — consume the JSON directly in Kotlin, compare all receipts and final state and return installed DB alias, digest and replay evidence.
- B — supply verified project, UID, workspace, enrolled device and monotonic session generation. Need per-owner atomic snapshot replacement including outbox, accepted journal, per-route cursors and review queue with generation check inside commit.
- D — map subject, task, planner and historical focus fields to ID-based commands. Review explicit detach, recurring identity, breaks and correction semantics. Keep Calendar effects separate.
- E — wire only after gates pass. Use separate local and delivery status, disable unsupported routes. Confirm verifier and diagnostic consumers.

B session port at base, A/D/E pending. A04 needs backup canaries from B. A05 needs installed replay. A06 needs hotspot devices. A13 needs emulator and switch tests.

## SF-C-002 • emulator only

[SF-C-001](https://github.com/gaganaweerakoon/StudyFlow/commit/b8ccc46e305a4824fea35c3529b7e83f21124f13)
is the shared fixture revision. See server/sync/README.md for A13 reproduction.
E can inject Admin Auth into server/auth/sync.mjs verifySync(auth, project,
bearer, workspaceId). Require current enrollment and service-specific scope in
the transaction, as demonstrated by server/sync/exchange.mjs. This API does
not grant assistant or Calendar access. A/B need per-device proof at refresh.
B's Repository CAS and D's local operation port now available. No installed
or live evidence. Direct workspace writes remain closed.
