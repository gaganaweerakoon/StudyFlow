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

## SF-C-003 • v1 remains compatible

[SF-C-002](https://github.com/gaganaweerakoon/StudyFlow/commit/6e9907dd9f313a9570adc5079a16abb2181df5b3)
and [CI](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/49235216944) passed.
A and Neon can add contracts/sync/v1/manual-focus.json after the subject alone.
Confirmed for D and E — authorized past Pip input maps to manual. Preserve pip
only in private history. E's existing projection is compatible. Use one projection
per operation. Never run two independent outboxes for the same study write.

D/E may use prepareStudySync from src/sync/study.ts for individual D commands
on a private draft. Bind command, study snapshot and journal to the same verified
session. Commit returned next, receipt, journal and eligible operation together
under B's epoch. Reuse the durable envelope verbatim on retry. Supply explicit
capture method and recurrence when needed. Bulk retiming and undo after
tombstone need review. Keep them local until supported. Kotlin regression matched
21 original results and both daily split totals. Add version-first pause and
series uniqueness checks from the v1 README.

## SF-C-004 • quota and authorization

[SF-C-003](https://github.com/gaganaweerakoon/StudyFlow/commit/253ad89f187f49e71ea77df5586601645b2f54e4)
preserves the original Kotlin trace. A — a scratch extension with a valid digest
and protocolVersion 2 was accepted by Replay.kt. Please add version rejection
before parsing and run the new validation examples. No change to the 21 results.

E — use emulatorFocusInbox in server/auth/focusInbox.mjs for fresh permission
lookup against verified membership. See server/sync/README.md. Recheck scope,
approval, expiry and original handle inside local commit. A revoked grant must
stop queued work. Never cache an online lease for later offline delivery.
B — project gen-lang-client-0903770013 applies only to the gated pilot.
Current checks require demo-studyflow with the exact DB-A identifier. No new
live registration. Quota.observe requires trusted cumulative usage outside this
process. Provider telemetry and billing remain disconnected.
