# StudyFlow Google Workspace Integration Setup & Security Model

StudyFlow uses **configuration-gated server-side OAuth 2.0 with PKCE** and **narrow backend transports** for Google Calendar and Google Drive backups.

Live Google Workspace integrations are **disabled by default (`STUDYFLOW_GOOGLE_WORKSPACE_LIVE=false`)** and fail closed unless all required OAuth credentials, exact redirect URIs, identity verification, session encryption, and durable server state storage are configured.

## Why Managed One-Click OAuth Is Not Used

StudyFlow restricts Google permissions strictly to:
- `https://www.googleapis.com/auth/calendar.app.created` (dedicated secondary `StudyFlow` calendar only — never `primary`, never other calendars)
- `https://www.googleapis.com/auth/drive.appdata` (hidden app-private `appDataFolder` only — never user Drive files)
- `openid` (verified immutable `sub` account identity only — no `email` or `profile` PII scopes requested)

Any broader or incomplete scope grant returned by Google's token endpoint is rejected fail-closed and revoked.

## Required Server Environment Variables

Set these on your trusted Node/Express server host (never in client `VITE_*` variables and never committed to git):

1. `STUDYFLOW_GOOGLE_WORKSPACE_LIVE=true`
2. `GOOGLE_OAUTH_CLIENT_ID=<your-gcp-web-oauth-client-id>`
3. `GOOGLE_OAUTH_CLIENT_SECRET=<your-gcp-web-oauth-client-secret>`
4. `STUDYFLOW_GOOGLE_OAUTH_SESSION_SECRET=<32+-byte random secret or base64/hex key>`
5. `STUDYFLOW_GOOGLE_OAUTH_REDIRECT_URI=https://your-host.example/api/integrations/google/oauth/callback`
   - Optional additional comma-separated exact allowlisted origins/callbacks via `STUDYFLOW_GOOGLE_OAUTH_ALLOWED_REDIRECT_URIS` and `APP_URL`.
6. `STUDYFLOW_GOOGLE_OAUTH_STATE_DIR=/var/lib/studyflow/google-oauth`
   - Must point to a **persistent, writable server directory** outside ephemeral container `/tmp` so encrypted refresh tokens and dedicated Calendar ownership records survive server restarts.
7. `STUDYFLOW_FIREBASE_PROJECT_ID=<your-firebase-project-id>` (falls back to `firebase-applet-config.json` `projectId` if present).

## Google Cloud Console OAuth Checklist

1. Configure OAuth Consent Screen scopes strictly to:
   - `openid`
   - `https://www.googleapis.com/auth/calendar.app.created`
   - `https://www.googleapis.com/auth/drive.appdata`
2. Create an **OAuth 2.0 Client ID** (`Web application`).
3. Register the exact authorized redirect URI(s):
   - `https://<your-app-origin>/api/integrations/google/oauth/callback`
   - `http://127.0.0.1:3000/api/integrations/google/oauth/callback` (local development only, when configured)
4. Keep Workspace live integration disabled until OAuth consent branding/verification and persistent server volume (`STUDYFLOW_GOOGLE_OAUTH_STATE_DIR`) are provisioned.

[Google Calendar OAuth scopes](https://developers.google.com/workspace/calendar/api/auth) · [Google Drive app data](https://developers.google.com/workspace/drive/api/guides/appdata) · [Google OAuth for web servers](https://developers.google.com/identity/protocols/oauth2/web-server)

## Security & Privacy Guarantees

- **Browser isolation**: OAuth access tokens and refresh tokens never leave the server; the browser receives only an `HttpOnly`, `SameSite=None` (on HTTPS), HMAC-signed opaque session cookie plus verified Firebase caller auth (`Authorization: Bearer <firebaseIdToken>`).
- **CSRF protection**: All state-changing `POST` routes enforce same-origin checks (`Origin`, `Referer`, and `Sec-Fetch-Site`) against the configured host/app origin allowlist.
- **Account binding**: Sessions bind `(studyflowUid, workspaceId, googleSub)` using immutable IDs. Connecting or disconnecting performs **zero** Calendar or Drive writes.
- **No silent mock fallback**: Production web sessions (`!demo`) never fall back to mock adapters; unconfigured hosts show Integrations as disabled. Synthetic preview remains strictly isolated to `?demo=1`.

## Vault Durability, Session Lifecycle & Limitations

- **Atomic encrypted persistence**: `EncryptedGoogleWorkspaceStore` encrypts vault state (`google-workspace-vault.v1.enc.json`) under `STUDYFLOW_GOOGLE_OAUTH_STATE_DIR` (`0o700` directory, `0o600` file) and writes via exclusive temp file (`O_CREAT | O_EXCL`) + full write + `fsync` + atomic `rename`.
- **Same-process serialization**: Read-modify-write cycles serialize via a module-level lock map keyed by resolved vault path so even multiple `EncryptedGoogleWorkspaceStore` instances in one Node process do not clobber concurrent writes.
- **Transactional session lifecycle & fail-closed guards**:
  - New OAuth connections use `installSession` (replacing any prior session for the same `(studyflowUid, workspaceId)` at `sessionVersion = 1`).
  - Token refreshes use `compareAndSetRefreshedSession` expecting the same `(sessionId, studyflowUid, workspaceId, googleSub, sessionVersion, refreshToken)` and no superseding session on that workspace.
  - If a session was deleted or superseded while a refresh was in flight, the stale refresh result is discarded fail-closed (`401 revoked`) with zero Calendar/Drive writes; stale tokens are only revoked on Google when no replacement session on the same `googleSub` exists (preventing accidental revocation of a valid replacement grant).
  - Outbound Calendar and Drive transports verify the active session before calling Google APIs.
- **Calendar ensure & duplicate prevention**:
  - Dedicated secondary calendar binding (`GET /calendars/{id}` + `POST /calendars`, never `calendarList.list`) is bound strictly to the server-recorded calendar ID for `(studyflowUid, workspaceId, googleSub)` — browser-supplied fallback calendar IDs are ignored and unsafe IDs (such as `primary`) are rejected with `403`.
  - First-time and deleted-calendar creation serialize in-process per account scope and persist a durable `pending` record before `POST /calendars`, verifying the provider echoes the exact created ID on both create and `GET` readback. If the vault record is inaccessible or a creation outcome is indeterminate, `calendar/ensure` fails closed rather than creating a duplicate calendar.
- **Drive pre-allocated ID & exact media verification**:
  - Backups pre-allocate one file ID per `(studyflowUid, workspaceId, googleSub, idempotencyKey)` via `GET /drive/v3/files/generateIds?count=1&space=appDataFolder&type=files` and durably reserve that ID in the encrypted vault before multipart upload with `mimeType: 'application/json'` and `parents: ['appDataFolder']`.
  - Concurrent or retried uploads reuse the reserved ID and recover from `409 Conflict` or lost provider responses solely by inspecting and verifying that known reserved ID (`GET /drive/v3/files/{id}`), never falling back to broad file listings.
  - Post-upload and restore verification distinguish raw UTF-8 media SHA-256 (verified against Google's `sha256Checksum` when present or a bounded `alt=media` readback + byte-for-byte check when absent) from StudyFlow's canonical `envelopeSha256` (`canonicalJsonSha256(serialized)`), and fail closed on mismatched bytes, wrong `spaces` (`appDataFolder`), non-JSON `mimeType`, account mismatch, or ambiguous legacy metadata.
- **Drive workspace isolation**: The server stores a versioned HMAC binding the verified Firebase user, StudyFlow workspace, and Google subject in Drive private metadata. Listing, download, upload verification, and known-ID recovery require this binding. Restore rechecks the connection and workspace-owned file just before the local commit. Old, unbound files stay untouched and are unavailable through this restore flow. If the source workspace still exists, export it locally and create a new backup from that workspace. This release does not migrate unbound Drive versions. Preserve the server key and vault across restarts. Replacing the key requires an owner-scoped recovery plan.
- **Calendar recovery**: An explicit sync can inspect and update matching server-recorded app-owned events after losing the browser ledger. It does not delete events merely absent from the current schedule. Before deletion, the server checks the workspace/account binding, the current event's StudyFlow ownership metadata, and Google's ETag. Events without a durable server ownership record are left untouched. A provider write whose ownership record was never saved therefore needs separate recovery.
- **Restore and connection ordering**: An origin-wide browser lock serializes Connect and Disconnect with the final restore checks and local transaction. The commit revalidates the active Google account and the selected Drive version after the workspace lock is acquired. This coordinates tabs in the same browser origin. A separate browser or device is not part of that lock.
- **Single-process / single-writer limitation**: In-process path locks, `refreshInFlight` deduplication, and scoped operation locks coordinate only within a single Node.js process. Running multiple worker processes or horizontally scaled containers against the same `STUDYFLOW_GOOGLE_OAUTH_STATE_DIR` is unsupported and would risk concurrent vault overwrites or stale-token races unless backed by a shared external transactional store.

## Browser Workspace and Desktop Availability

- Signed-in StudyFlow web sessions save workspace changes in this browser’s IndexedDB, keyed by the Firebase user ID. Drive restore reports success after a local transaction has saved and read back the restored snapshot. This storage is local to the browser and origin. Keep independent backups before clearing browser site data or moving devices. The hosted Google Workspace integration is disabled by default and requires the server configuration listed above.
- Windows/Tauri desktop (`isTauri()`) does not use browser server OAuth routes and remains explicitly unavailable for Google Workspace live sync here.

**Calendar deletions:** Live sync never deletes an event just because it is missing from this browser's schedule or sync record. It still exports current lessons. If the dedicated calendar has unresolved events, StudyFlow keeps them and shows **Calendar needs review**; review the events in Google Calendar. This protects schedules when using a fresh browser or another device.
