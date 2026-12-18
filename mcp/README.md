# StudyFlow for ChatGPT

This is an opt-in, single-user Windows development build. It uses the **same local SQLite workspace as StudyFlow Offline**. Close other instances and back up first. Start with a disposable Windows profile and synthetic study records. The standard Offline release has no MCP connection.

## Run on the Windows PC

1. Install Node 24, Bun 1.4.5, the stable Rust MSVC toolchain, Microsoft C++ Build Tools and WebView2. From the repository root, run the following commands in PowerShell.

   ```powershell
   bun install --frozen-lockfile
   bun run desktop:mcp
   .\src-tauri\target\release\studyflow.exe
   ```

   The build uses the offline Rust feature, the MCP frontend, and a CSP that permits the loopback bridge. It skips bundling. Leave this app running.

2. Configure a dedicated, trusted public HTTPS origin with a reverse proxy or tunnel to **http://127.0.0.1:43180 only** on this PC. Forward all paths, including OAuth discovery, with authorization headers and request bodies intact. Never expose port 43181, the Vite dev server or the database. Disable body, credential and query logging. For a temporary test, run `cloudflared tunnel --url http://127.0.0.1:43180` and use its assigned HTTPS origin. A new hostname requires new ChatGPT configuration.

3. In another terminal at the repository root, substitute the actual origin without a path.

   ```powershell
   node --import tsx mcp/server.mjs https://studyflow.example.com
   ```

4. Open **Settings → Advanced → ChatGPT MCP** in StudyFlow. Enter the private desktop key printed in the terminal. Choose **Connect workspace**. Keep the displayed one-time code private.
5. In a ChatGPT account with [developer mode and custom MCP write tools](https://developers.openai.com/apps-sdk/deploy/connect-chatgpt/), create a custom app using the printed HTTPS URL ending in `/mcp`. Select OAuth and dynamic client registration. The relay supports PKCE S256, RFC 9207 and the stable ChatGPT callback. If the builder shows a callback-specific URL, set `STUDYFLOW_CHATGPT_CALLBACK` to that exact https://chatgpt.com/connector/oauth/… URL before starting the relay. Only enter the one-time code on your own HTTPS authorization page. Never paste either key into a conversation.
6. Select the app in ChatGPT. Try “List my StudyFlow subjects. Create a Mechanics unit in Physics, a Dynamics chapter and a linked Markdown note explaining inertia. Preview the changes first.” Confirm the changes in StudyFlow, reopen the app and check again. Use **Disconnect ChatGPT** to revoke access. Stop the tunnel when finished.

The relay holds one desktop session and one OAuth grant in memory. Closing the app stops execution. A missing heartbeat for 30 seconds invalidates the session. Reconnect and reauthorize after disconnecting. Restarting the relay loses dynamic client registrations and may require recreating the custom app. A write already dispatched to SQLite can finish during disconnect. Read back the record after any interruption before retrying.

## Access and limits

The OAuth grant is limited by local permissions in Advanced. Those permissions can extend to reading, creating, editing and deleting study data, including private note text. Results pass through your HTTPS provider and ChatGPT. Only authorize a trusted account and keep write approvals enabled. The relay does not persist records or queue commands for an offline workspace.

- **studyflow_list** searches one collection and returns IDs and a version. **studyflow_read** retrieves a record, paging large JSON responses.
- **studyflow_schema** describes fields for subjects, units, chapters, topics, folders, notes, tasks, sessions, goals, decks, flashcards, exams, quizzes and focusHistory.
- **studyflow_apply** accepts the latest version and up to 100 changes. Omit an ID to create. For edits supply the exact ID and changed fields. An array replaces that field. Use `preview: true` for validation without saving. IDs in a preview are temporary. Assign an alias such as `chapter` to a creation and use `$chapter` in a subsequent ID field in the same batch.
- **studyflow_delete** takes the current version, collection and exact ID. Linked and protected records have deletion restrictions. Archive syllabus items when possible.

Planner sessions and recorded focus history are separate. The connector does not expose raw SQL, credentials, local files, PDF bytes, Pip history, arbitrary settings or every UI action. See [the capability matrix](CAPABILITIES.md) for recurring sessions, timer controls, study reports, flashcard reviews and practice grading. The public request limit is 512 KiB. One call can run at a time. Check records after timeouts or concurrent edits.

## Verification

Run from the repository root after installing the locked dependencies. Set CHROME to the Chromium executable if it differs from /usr/bin/chromium.

```sh
bun run lint
node --import tsx --test mcp/*.test.mjs tests/studyflow-release.test.ts tests/refactor-*.test.ts src/desktop/workspaceHost.test.ts
node offline/prepare.mjs && node offline/pip-check.mjs
bun run build:mcp
node --import tsx mcp/acceptance.mjs
```

The acceptance test uses the built React frontend, Chromium, real HTTP and the MCP SDK with disposable SQLite behind simulated Tauri IPC. It needs port 43181 free. Run it immediately after building the MCP frontend because the other frontend builds replace dist. Native Windows, an actual HTTPS tunnel and a live ChatGPT account require separate acceptance.

## Write receipts and recovery

Supply a new operationId (8–96 letters, digits, underscores or hyphens) on each write. After an interruption retry the identical arguments including the original version and ID. The last 128 receipts travel with the workspace. A verified replay identifies the original record IDs and reports the current version. Re-read those records to see later changes. Previews never consume IDs. Older clients that omit operationId receive a generated ID only on success.

Use studyflow_undo with the saved targetOperationId, a fresh operationId and current version before closing the app. It restores the last batch from memory only while the same workspace and study tables remain unchanged and focus is idle. It does not reverse previously awarded rewards. Keep a separate backup for larger edits. If a local edit lands during a remote save, the app checks the replacement local snapshot before reporting a rollback. A crash between those two native saves requires rechecking the data after restart.

Each connection starts read-only with private notes and folders excluded. In Advanced, enable only the extra permissions needed and confirm each warning. For the example above enable Private notes, Edit study records and Bulk changes. Disconnect resets all permissions. Activity displays method names and outcomes, never study text or keys. Temporary polling failures retry within the same authenticated session. Token revocation invalidates that session. A new desktop session still requires pairing.
