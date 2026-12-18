# StudyFlow for ChatGPT

The [Windows x64 preview](https://github.com/gaganaweerakoon/StudyFlow/releases/tag/v2.1.4-mcp) installs StudyFlow with the optional ChatGPT relay. Choose the file ending in x64-setup.exe. This replaces the regular Offline executable. The regular update feed stays unchanged and a later Offline update may replace the preview. Live ChatGPT account compatibility still needs verification.

This is an opt-in, single-user Windows build. It uses the **same local SQLite workspace as StudyFlow Offline**. Close other instances and back up first. Start with a disposable Windows profile and synthetic study records. The standard Offline release has no MCP connection.

## Run on the Windows PC

1. If you used the installer, open StudyFlow and skip to step 2. To build from source, install Node 24, Bun 1.4.5, the stable Rust MSVC toolchain, Microsoft C++ Build Tools and WebView2. From the repository root, run the following commands in PowerShell.

   ```powershell
   bun install --frozen-lockfile
   bun run desktop:mcp
   .\src-tauri\target\release\studyflow.exe
   ```

   The mcp Rust feature includes offline. Keep the studyflow-relay directory beside studyflow.exe. Both the Node runtime and relay script are checked against build-time SHA-256 hashes. No installer is built. Leave the app running.

2. Configure a dedicated, trusted public HTTPS origin with a reverse proxy or tunnel to **http://127.0.0.1:43180 only** on this PC. Forward all paths, including OAuth discovery, with authorization headers and request bodies intact. Never expose port 43181, the Vite dev server or the database. Disable body, credential and query logging. For a temporary test, run `cloudflared tunnel --url http://127.0.0.1:43180` and use its assigned HTTPS origin. A new hostname requires new ChatGPT configuration.

3. Open **Settings → Advanced → ChatGPT MCP → View screenshot guide**. Choose **Start the included relay**, enter your HTTPS origin without /mcp, then select **Connect workspace**. StudyFlow starts the packaged relay and exchanges the desktop key locally. No desktop key is stored. The included relay stops on disconnect or when StudyFlow exits. No public host or tunnel is provisioned by entering the address.

4. If using a separately managed relay instead, start it with `node --import tsx mcp/server.mjs https://YOUR-HTTPS-HOST` and choose **Use a running relay**. Enter the desktop key only in Advanced. For either method, choose **Copy MCP URL** and keep the pairing code private.

5. In [ChatGPT Plugins](https://developers.openai.com/apps-sdk/deploy/connect-chatgpt/), select + and Add custom MCP server using the printed HTTPS URL ending in `/mcp`. Select OAuth and dynamic client registration. The relay supports PKCE S256, RFC 9207 and the stable ChatGPT callback. If the builder shows a callback-specific URL, use a separately managed relay and set `STUDYFLOW_CHATGPT_CALLBACK` to that exact https://chatgpt.com/connector/oauth/… URL before starting the relay. Only enter the one-time code on your own HTTPS authorization page. Never paste either key into a conversation.
6. Select the app in ChatGPT. First request a subject list with every permission off. For a disposable write test, enable Private notes, Edit study records and Bulk changes. Try “List my StudyFlow subjects. Create a Mechanics unit in Physics, a Dynamics chapter and a linked Markdown note explaining inertia. Preview the changes first.” Confirm the changes in StudyFlow, reopen the app and check again. Use **Disconnect ChatGPT** to revoke access. Stop the tunnel when finished.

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
node mcp/https-acceptance.mjs
```

The acceptance test uses the built React frontend, Chromium, real HTTP and the MCP SDK with disposable SQLite behind simulated Tauri IPC. It needs port 43181 free. Run it immediately after building the MCP frontend because the other frontend builds replace dist. The HTTPS variant needs OpenSSL and generates a disposable loopback certificate. It drives the consent form in Chromium through a reverse proxy, verifies the secure cookie flow and captures the callback at the proxy. It never signs in to ChatGPT. The branch workflow separately checks the native Windows executable in a disposable Windows profile. An actual public HTTPS endpoint and a live ChatGPT account require separate acceptance.

## Write receipts and recovery

Supply a new operationId (8–96 letters, digits, underscores or hyphens) on each write. After an interruption retry the identical arguments including the original version and ID. The last 128 receipts travel with the workspace. A verified replay identifies the original record IDs and reports the current version. Re-read those records to see later changes. Previews never consume IDs. Older clients that omit operationId receive a generated ID only on success.

Use studyflow_undo with the saved targetOperationId, a fresh operationId and current version before closing the app. It restores the last batch from memory only while the same workspace and study tables remain unchanged and focus is idle. It does not reverse previously awarded rewards. Keep a separate backup for larger edits. If a local edit lands during a remote save, the app checks the replacement local snapshot before reporting a rollback. A crash between those two native saves requires rechecking the data after restart.

Each connection starts read-only with private notes and folders excluded. Permission switches stay locked until OAuth authorization finishes. In Advanced, enable only the extra permissions needed and confirm each warning. For the example above enable Private notes, Edit study records and Bulk changes. Disconnect resets all permissions. Activity displays method names and outcomes, never study text or keys. Temporary polling failures retry within the same authenticated session. Token revocation invalidates that session. A new desktop session still requires pairing.
