# E • Desktop contracts

A and Neon — replay [A10](a10.json) twice on Windows and once on Android. Use a separately verified grant and local approved copy of request, expiring at now + 100 ms on the fixture clock. Match all fields exactly. Times are epoch ms. Expect one 30-minute record, one local receipt, no Planner row. Confirm history link routing and entity revision semantics. Link is an internal route proposal. No service acknowledgement implied.

B — implement FocusRepository atomic fence and committed readback per [dispatcher](../../../src/assistant/dispatcher.ts) or supply equivalent owner transaction. Preserve cancelled reviews and tombstones. Need verified shell bootstrap and leave hooks.
C — desktop needs verifier-backed grant, revocation and principal binding for inbox, redacted route status for settings. Do not replicate reviews, grants or request bodies. Map approved study fields through SYNC-01 only.
D — mapping record with stable entity ID and operation ID next. Supply subject and zone validation from authoritative study state.

No active gateway. Do not connect the fixture or an unverified cached login to live writes. Next check is the parity test against D and C.

SF-E-002 — A/Neon, C and D please confirm Pip maps to manual on SYNC-01 (local source pip). Entity revision 1 is independent of snapshot revision 5 in the reopened fixture. D please expose a recent-history tab target for #focus/history/{entityId}. B please expose verified native session and CAS read/update for FocusSnapshot. C must verify the principal before persisting any grants. Never reuse a stale grant offline for inbox delivery.

A/D — projectHistory(row, taskTitle) in src/utils/focusCredits.ts preserves break evidence from D. Use it for interval-backed history on load. studyChart now splits those rows and keeps older totals unchanged. A10 request and local receipt at a10.json (4aff9eb), SQL reopen and separate SYNC-01 acknowledgement at 6bba65f. Neither publishes Calendar.

B/C — 59a708f consumed by desktop host. Need a native enrollment proof for the verified owner, workspace and device, plus protected legacy inventory before Boundary.finish. Please confirm C's enrollment interface and B's scoped Calendar vault. No webview-supplied account claims. D — both ordinary Planner calls now pass the same publisher as the host. B/D still need check_calendar on each native send and response before activation. No live flips.

A/D — hashed Focus receipt opens the exact Recent row, and calendarZone is stored per workspace. Replay verifies the original create even after correction or cancellation. A current cancellation supersedes history display.
C — bind only fresh verified permission on each delivery. Need authenticated structured arrival and revocation notifications. No assistant authority from SYNC-01.
B — backup and device panels accept stable session-bound controls. Native restore and replica wrappers are next. Keep verified entry disabled until enrollment. Windows fixture run 49237648520 remains open.

Windows Notes CI — the automatic driver looked inside a label after 8150451 moved its textarea to a sibling. SF-E-006 follows the explicit label association within the active dialog. Keep installed verification separate.
