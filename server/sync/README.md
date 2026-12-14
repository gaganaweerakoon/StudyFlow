# Isolated exchange checks

Use Node 24, Java 21 and a disposable checkout. Install the repository's locked
dependencies first. Keep Admin outside the client package and run a fresh suite.

```sh
npm install --prefix server/sync --no-save --package-lock=false firebase-admin@14.6.0 firebase-tools@15.39.0
server/sync/node_modules/.bin/firebase emulators:exec --config firebase.sync.json --project demo-studyflow --only auth,firestore "node --test server/sync/emulator.test.mjs"
node --import tsx --test firestore.rules.test.ts src/firebase/*.test.ts src/account/*.test.ts src/sync/*.test.mjs server/auth/*.test.mjs
```

The CLI must bind loopback. Never deploy this config. DB-A is an emulator
database name here. Other deployments and credentials stay outside this test.
Only an enrollment authority may assign device_id and device_epoch claims and
device membership. The test changes synthetic claims to issue independent
tokens. A real deployment must bind per-device sessions and verify possession
on renewal, never use user-wide claims as a persistent device credential.

Each push reconstructs up to 128 accepted changes, writes four documents
atomically and pauses at capacity. Pull pages hold at most 16. This correctness
reference is intentionally too expensive for live use. Require indexed
base reconstruction, measured shared quota, reviewed access, backup and
revocation tests before a live pilot. Reject oversized transport frames before
JSON decoding. Direct clients cannot mutate records or manufacture receipts.
