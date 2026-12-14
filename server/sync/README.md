# Isolated exchange checks

Use Node 24, Java 21 and a disposable checkout. Install the repository's locked
dependencies first. Keep Admin outside the client package and run a fresh suite.

```sh
npm install --prefix server --no-save --package-lock=false firebase-admin@14.6.0 firebase-tools@15.39.0
server/node_modules/.bin/firebase emulators:exec --config firebase.sync.json --project demo-studyflow --only auth,firestore "node --test server/sync/emulator.test.mjs"
node --import tsx --test firestore.rules.test.ts src/firebase/*.test.ts src/account/*.test.ts src/sync/*.test.mjs server/auth/*.test.mjs
```

The CLI must bind loopback. Never deploy this config. DB-A is an emulator
database name here. Other deployments and credentials stay outside this test.
Only an enrollment authority may assign device_id and device_epoch claims and
device membership. The test changes synthetic claims to issue independent
tokens. A real deployment must bind per-device sessions and verify possession
on renewal, never use user-wide claims as a persistent device credential.

Each push validates up to 128 accepted changes, writes four documents
atomically and pauses at capacity. Pull pages hold at most 16 contiguous
entries. Missing or corrupt journal entries return `rebaseline`. Direct
clients cannot mutate records or manufacture receipts. Direct receipt reads
require current device membership. Disable or advance the membership epoch in
addition to revoking Firebase credentials for immediate direct-read revocation.

The exchange accepts an optional trusted abort signal and rejects envelopes
above the 32 KiB decoded-input limit. A future transport must cap bytes before
decoding. An interrupted reply may follow a successful commit. Resume with the
same operation ID and confirm the receipt under the original active session.

The exchange and Focus inbox use one process-local daily quota guard for the
emulator group. It conservatively charges Firestore document reads, query
limits and attempted writes, including repeated transaction attempts.
`observe(database, windowStart, amounts)` accepts cumulative usage from trusted
producers whose usage is outside those charges, including other database
aliases. The tests feed synthetic DB-B and DB-C usage. There is no metrics feed
or durable accounting across emulator restarts. Direct client profile and
receipt access and real-time updates require measured external usage.

`exchange.diagnostic()` and `inbox.diagnostic()` expose environment, alias,
protocol version and aggregate quota counts with 70%, 90%, exhaustion and UTC
reset time. A quota response pauses delivery while committed local work and
its operation IDs remain available for recovery. Denied access requires an
active authorized session. An unavailable service permits bounded retry of the
same operation. The diagnostics omit record content, credentials and identity.

## Focus inbox verifier

`emulatorFocusInbox(app, auth, db).authorize(bearer, workspaceId, grantId,
{signal})` returns `{status:'verified', permission}` in E's dispatcher
`Permission` format. The grant comes from a trusted enrollment authority at
`users/{uid}/workspaces/{workspaceId}/focusGrants/{grantId}` and requires the
device's separate `focusInbox` membership permission. The grant is scoped to
one owner, workspace, device epoch, subject and `focus.past.create` principal.
`revoke` with the same arguments marks the device's grant revoked and is safe
to retry. Client rules deny grant reads and writes.

Treat the result as an online authorization for the active local session.
Revalidate immediately before delivery and on launch, reconnect and while the
inbox is open. Expiry is capped at thirty seconds. Abort on leave, and check the
original session in the owner's local commit fence. An ordinary denial blocks
the attempt and may recover through fresh authentication. Only explicit local
revocation or a verified `revoked` result for the same bound grant authorizes a
persistent marker. The desktop host must write that marker through the original
Focus document's native compare-and-swap and recheck the session on retry. Each
arrival commit must enforce its delivery fence and lease expiry within the
native write boundary. Requests and approvals stay private.
There is no public gateway or grant provisioning path in this reference.

Before a live pilot, verify indexed base reconstruction, reviewed access,
backup and revocation, and durable measured group quota. Evaluate App Check
monitoring on a supported Windows path and mobile before enforcement. Any push
signal should prompt a pull. Crash reporting requires separate consent,
redaction and retention review.

## Foreground host and restart test

Run three fresh emulator invocations using the command above. Replace the
test path with server/auth/emulator-membership.mjs for registration. For the
third invocation build the synthetic native example first using
`cargo build --locked --manifest-path src-tauri/sync-store/Cargo.toml --example synthetic`
and use server/sync/native-replay.mjs on Linux. Keep the test dependencies
under server so both the auth and sync test directories can resolve Admin.

In the trusted emulator process call emulatorForeground with app, auth,
named database and {sessions,session,getBearer,onStatus,quota}. The native
credential provider must require a verified online opening for the exact
original session. Use transport and watch only for the cloud route. Watch
only the workspace root. An initial snapshot and subsequent updates produce
empty invalidations after renewed authorization. The replica pulls through
the ordinary verified service. A credential change, expiry, quota failure
or failed stream requires host reconciliation and explicit re-opening.
Revoke membership in the service immediately. A quiet subscription may
remain attached until its next event or expiry, so stop it on leave.
Never ship these Admin dependencies, service objects or raw events to a
renderer or Android client.
