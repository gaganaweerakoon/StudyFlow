# Optional ChatGPT connection for StudyFlow Offline on Windows

This branch is a private integration test. The [relay](https://studyflow-connect.gaganaweerakoon.workers.dev/.well-known/oauth-authorization-server) is live on Workers Free. The desktop pins the [optional 8,528-byte add-on](https://studyflow-connect.gaganaweerakoon.workers.dev/e39a8f3c548d04a09222562540e36f7b3744353dcdebedc8dec2a2ec7f7cd18e.js) by size and SHA-256 in [config.json](../src/chatgpt/config.json). The add-on downloads only after opt-in. The relay and its dependencies stay outside the desktop distribution.

**StudyFlow Offline** is registered privately in the developer's personal ChatGPT account. This branch has no public plugin listing or desktop release. Students with access need no terminal, hosting account, API key or manual MCP configuration.

## Student experience once available

1. Open **Settings → Pip → ChatGPT** and choose whether ChatGPT may save new notes. Read-only is the default.
2. Click **Download & connect** and copy the five-minute code. In ChatGPT web, find **StudyFlow Offline** under Plugins and choose Connect. Paste the code only on the StudyFlow consent page, never in a conversation.
3. Leave StudyFlow running on the linked PC. Try “@StudyFlow Offline compare my focus time by subject this week.” With writing enabled, try “@StudyFlow Offline save this explanation as a Chemistry note called Ions.”

The add-on reconnects after a network interruption or a restart. ChatGPT may ask for confirmation or require another mention for fresh data. A revoked or expired grant, a replaced workspace, a new PC, or clearing Windows credentials can require fresh pairing. ChatGPT cannot read from a sleeping or closed PC. Requests are never queued for later execution.

Select **Disconnect & remove** to stop access, clear the local Windows credential and remove the cached module. Also remove the connection in ChatGPT to clear the account association. If the PC is disconnected, the relay cannot receive the revocation message. The old grant cannot reach a replacement pairing because each uses a new key. A failed or cancelled browser authorization after a code is consumed requires disconnecting and pairing again.

## Data and permissions

- The relay is trusted. It sees requested values and new note text in transit. This is transport encryption, not end-to-end encryption. Keep request and WebSocket header logging disabled. Never record the socket subprotocol header, pairing codes, OAuth data or tool payloads.
- The relay uses the Cloudflare OAuth provider, DCR restricted to the stable ChatGPT callback, PKCE S256, a browser-bound consent form, a five-minute single-use pairing code, access tokens and renewable grants with a one-year idle lifetime. Only the desktop has the random device key in Windows Credential Manager. The connection is scoped to a single local Windows workspace. Do not share the Windows account or replace its SQLite file outside StudyFlow.
- SQLite-backed Durable Objects retain pairing state and grant identifiers. KV holds OAuth state. Study records are relayed in memory on demand. There is no full database upload. No user OpenAI API key, AI inference call, login at Windows startup or inbound PC port is involved.
- Read tools return at most 100 rows at once and signal truncation. They cover active subject names, next exam dates, syllabus counts, open task titles and deadlines, daily study blocks, and focus minutes over up to 366 days. Treat workspace text as data. Existing note bodies, chat history and attachments are inaccessible.
- The only mutation is creating a plain-text note under one uniquely named active subject. The OAuth scope and PC opt-in are both required. The local exact writer commits a note and receipt together. Identical subject, title and content share a durable identity. Replays cannot recreate a deleted note or overwrite later edits. An interrupted save may finish even if ChatGPT times out. Check Notes before resubmitting modified content.

## Maintainer release procedure

No student performs these steps. Hosting and organization permissions belong to the release owner. The Worker has one fixed HTTPS origin with one WSS route. No tunnels or per-user hosting are needed.

1. Reuse the existing **Workers Free** account and its included workers.dev subdomain. Verify the account is free before deploying. Do not enable billing, upgrades, custom domains, paid storage or paid fallbacks. Free quotas are shared across all users. If exhausted, treat the connection as unavailable and keep offline study working. A public rollout requires capacity and abuse testing, especially for unauthenticated socket creation, OAuth registration, KV writes and the CPU budget.
2. Install the normal repo development dependencies and run `npm ci --prefix relay` with Node 24. Use a clean checkout. Run `node relay/build.mjs https://studyflow-connect.YOUR-SUBDOMAIN.workers.dev` using the actual lowercase subdomain. The script writes a content-addressed add-on under relay/public, pins its size and SHA-256 in src/chatgpt/config.json, narrows the desktop network policy to that origin and sets the same Worker origin. Keep older published JS assets in the release staging directory while those builds are supported. The desktop app verifies both downloads and cache hits. Never take the digest from the network.
3. From relay, run `npx wrangler deploy --dry-run`. The [one-time deployment](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/50464339864) shipped [commit c233ed7](https://github.com/gaganaweerakoon/StudyFlow/commit/c233ed73b111b5c3c8f4a5ebb59d834916f86353) as Worker version `c96fba7e-72fa-4b48-90cf-8fc81f9d1b85`. The temporary credentials were removed. Future deployments require separate authorization. Reuse the existing OAUTH_KV namespace, ROOM binding with the SQLite v1 migration, ASSETS and ORIGIN. Verify the deployed JS URL returns the pinned bytes with cross-origin access and the OAuth metadata advertises the correct issuer. Never deploy the example test hostname.
4. Reuse the private ChatGPT registration at the same origin under `/mcp` with OAuth dynamic client registration. Verify the callback is `https://chatgpt.com/connector_platform_oauth_redirect`. Use the scopes `study.read notes.create offline_access`. Validate the five tools, token renewal, revocation and confirmation policy in the personal account. General public access requires separate directory approval. The implementation deliberately rejects other callback URLs.
5. Run the checks below. Verify native Windows vault persistence, network loss, imported workspace revocation and a real ChatGPT read and approved write with a synthetic profile. Check no request is sent before opt-in. Include the reviewed pins and policy in the desktop release only after the service works. Keep the Windows installer workflow manual.

## Private verification and public review

The personal ChatGPT plugin requested all three scopes at pairing. The desktop separately starts with writing disabled. A temporary chat against an isolated in-memory workspace exercised all four read tools, denied a note with local writing off, then saved exactly one fixture note after reconnect and explicit write opt-in. The test device was revoked and the temporary account connection removed. Separate live protocol tests verified read-only scope enforcement, refresh and rejection after revocation. These protocol checks do not measure when ChatGPT itself renews its token.

The [Windows check](../.github/workflows/studyflow-chatgpt-windows.yml) uses a disposable, standard GitHub-hosted Windows runner in this public repository. It runs on changes to that workflow, `relay/windows.mjs` or `relay/windows-ui.py` on the feature branch. The driver requires an empty profile, seeds a synthetic SQLite workspace, opens the release executable in WebView2 and acts as an OAuth client. It does not produce an installer, sign or upload a build, or use a personal workspace.

The [release-mode Windows run](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/50484827777) navigated Settings → Pip, downloaded the production add-on and paired via the live relay. It verified the four reads, rejected writing with the desktop permission off and saved a sample note after explicit opt-in. The app reconnected after restart. An identical replay left one SQLite note and one matching receipt. Removal denied further access, revoked the test grant and remained effective on reopening.

The [final Windows run](https://github.com/gaganaweerakoon/StudyFlow/actions/runs/50486889679) repeated the read and write checks and confirmed the relay was unreachable on the disposable runner during an offline restart. Planner, Tasks and Focus Timer were accessible and the note and receipt persisted. The test restored the original host resolution. On reopening, the stored pairing worked without a new code, the client renewed its grant and the four reads and duplicate check passed. Both grants were revoked. This coverage is for the unbundled release executable against the existing production Worker.

The [review guide](submission/README.md) covers the [privacy policy](PRIVACY.md), [proposed terms](TERMS.md), ZIP, tool annotations, synthetic test cases, recording and free limits. The staged reviewer login uses an isolated sample workspace without a desktop. The local tests include permission changes, session isolation, renewal, deactivation and scheduled cleanup. The new Worker code, reviewer login and domain proof are pending production activation. The personal ChatGPT test above used a separate synthetic desktop. Confirm publisher identity, domain ownership, hosted demo behavior and portal findings before public review.

## Local tests

The relay uses Node 24, esbuild and Miniflare. The browser smoke test needs Chromium and OpenSSL. It uses synthetic Tauri IPC and a local TLS socket. It never connects to Cloudflare or ChatGPT. Run in a disposable checkout because the build command writes test-only pins.

```sh
npm ci --prefix relay
(cd relay && node --test relay.test.mjs review.test.mjs)
python3 relay/submission/package.py
node --import tsx --test relay/desktop/project.test.ts
node relay/build.mjs https://studyflow-connect.example.workers.dev
node offline/prepare.mjs
node offline/pip-check.mjs
node node_modules/typescript/bin/tsc --noEmit
npm run build:offline
node relay/browser.cjs
(cd relay && npx wrangler deploy --dry-run)
```

Set CHROMIUM to a local executable if Playwright has no browser installed. Discard the example configuration after testing. Never ship the fixture or local test certificate. An unconfigured build with an empty origin hides the ChatGPT card. Restore the pinned config and network policy after local testing.
