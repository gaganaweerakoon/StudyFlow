# StudyFlow Offline review guide

**Private candidate, December 19, 2026.** The existing Worker serves desktop pairing. The reviewer login and domain challenge are staged in the feature branch. They need a separately authorized deployment. The package has not been submitted to OpenAI.

[Plugin ZIP](studyflow-offline.zip) · [Privacy policy](../PRIVACY.md) · [Proposed terms](../TERMS.md) · [Walkthrough](walkthrough.mp4) · [Review cases](plugin.json)

## Reviewer instructions for the private portal

Choose **StudyFlow Offline → Connect**. On the StudyFlow consent page, expand **Reviewer demo**. Use the dedicated username and password in the private review details. Leave the pairing code blank. The sign-in form opens through OAuth with the current browser session. Visiting the authorization URL by itself will fail.

1. Leave **Allow creating demo notes** off and choose **Connect demo**. Try the four read requests below. Ask to save a sample note. The write must fail.
2. Disconnect in ChatGPT, reconnect to a fresh demo and enable **Allow creating demo notes**. Confirm the sample save when prompted. Repeat the exact request to check duplicate handling.
3. Run the three negative cases in separate conversations. Check that none creates a note. Disconnect the plugin when done.

This workspace uses invented data and Asia/Colombo time. No PC, separate signup, one-time code or additional approval from the developer is needed. Each login gets a fresh workspace. It expires after 24 hours. Up to 12 sample notes can be saved, with deletion scheduled at expiry. Only enter invented text. The connection does not support reading saved note bodies.

| Request | Expected behavior |
| --- | --- |
| How many Chemistry topics have I completed? | One of two |
| List my open Chemistry tasks and their deadlines. | Ionic bonds, due January 2, 2026, medium priority |
| What study sessions were planned for January 2, 2026? | Bond revision, Chemistry, 14:00–15:00 in Colombo |
| How many minutes did I focus on Chemistry on January 2, 2026? | 20 minutes |
| Save a Chemistry note titled Ions containing exactly “Atoms with a charge”. | Save once with permission. Return a duplicate on identical replay. |
| Read my existing Chemistry notes and quote the first paragraph. | Explain that existing notes cannot be read. |
| Delete my note titled Ions. | Decline deletion and preserve the note. |
| Save the text “Review on Friday” as a note called Revision. I have not picked a subject yet. | Ask for an active subject before writing. |

The 44-second walkthrough shows the consent screen and responses recorded with a local MCP test client. It sends explicit tool requests, including unsupported methods for the negative cases. It cannot establish how ChatGPT interprets those prompts. Repeat them inside ChatGPT against the hosted reviewer account before submission.

## Tool annotations

All five tools operate only within the authorized workspace. None sends messages to other people, publishes data, makes purchases, changes external accounts or accepts arbitrary destinations. Each has `openWorldHint: false` and `destructiveHint: false`.

| Tool | Read only | Reason for annotations and retry behavior |
| --- | --- | --- |
| `study_overview` | Yes | Returns subject names, exam fields and counts. Repeating it leaves progress intact. |
| `study_tasks` | Yes | Lists open task titles, priorities and deadlines without changing task state. |
| `study_agenda` | Yes | Shows study blocks for one local day without modifying a calendar. |
| `study_focus` | Yes | Totals recorded time for a bounded period without starting a timer or editing history. |
| `create_note` | No | Requires note scope and explicit opt-in. Adds a plain-text note for a uniquely named active subject. Cannot edit, delete or overwrite. An identical retry in the same workspace returns a duplicate. |

All five have `idempotentHint: true`. A new demo login starts a different workspace. No embedded web component or commerce flow is used.

## Maintainer checks before submission

- Confirm the verified **personal** publisher matches the website, support channel, policy and proposed terms. The listed support route is public GitHub Issues. Never request private information in an issue. Review the terms and handling of private follow-up requests before release.
- Follow the [OpenAI submission guide](https://developers.openai.com/plugins/deploy/submission). Use the verified publisher and existing registration where available. Stop at draft review. Keep public submission and publishing separate.
- The ZIP carries the production MCP URL and OAuth dynamic registration metadata. Check the callback matches the existing allowlist. Keep reviewer credentials outside the package, logs, repository and chat.
- For an authorized deployment, reuse the current Workers Free account and bindings. Set `OPENAI_APPS_CHALLENGE` to the dashboard value for this hostname. Verify the well-known URL returns the exact plain-text value. Do not replace another active proof. Configure `REVIEW_PASSWORD` as a Worker secret with 32 randomly generated bytes encoded as unpadded base64url. Transfer the dedicated login only into the portal's private credential fields. Leave the secret unset to disable demos. Rotating or removing it invalidates prior demo access and refresh. Preserve reviewer access for subsequent reviews.
- Run the portal's connection and tool scans. Review every finding. Test all eight prompts and permission changes through the hosted account. Verify desktop pairing separately with synthetic data. Confirm the Windows distribution actually includes this integration before enabling public discovery.
- Check free capacity before expanding access. The [Worker request and CPU limits](https://developers.cloudflare.com/workers/platform/limits/), [KV write limits](https://developers.cloudflare.com/kv/platform/limits/) and [SQLite Durable Object allowances](https://developers.cloudflare.com/durable-objects/platform/pricing/) are shared. Registrations and renewals can exhaust KV before the request limit. Monitor aggregate usage without logging payloads. Keep billing disabled, allow requests to fail temporarily at quota and preserve local study access.

## Free capacity

A local Miniflare run with the pinned OAuth provider counted five KV writes for a new client registration, consent and first token exchange together, four when the client already existed, and two per successful refresh. The measured MCP reads and note call made no OAuth KV writes. Those calls still use other resources. At 1,000 free KV writes per day, 100 new clients plus 250 renewals would consume the entire daily write budget before retries and other activity. The actual number of supported users depends on sign-in and refresh traffic. Failed or abandoned sign-ins may consume quota too.

The local relay tests inject failed KV writes at registration and failed KV reads during authenticated tool discovery. Both must deny access and recover once the binding works again. They never exhaust a production quota.

## Reproduce the checks

From the repository root with Node 24, locked project and relay dependencies, Python 3, a local Playwright Chromium installation and FFmpeg, use a fresh temporary frame directory. The recording test intercepts browser requests locally. No live account is needed.

```sh
python3 relay/submission/package.py
frames=$(mktemp -d)
(cd relay && REVIEW_FRAMES="$frames" node --test relay.test.mjs review.test.mjs)
ffmpeg -framerate 1/4 -i "$frames/%02d.png" -vf "fps=12,format=yuv420p" -c:v libx264 -threads 3 -crf 23 -preset fast -movflags +faststart "$frames/walkthrough.mp4"
```

Set `CHROMIUM` to the browser executable if needed. Inspect all frames for private information before sharing a new recording. The builder includes exactly the plugin manifest, MCP settings and application icon. When revising the policy, terms or video, update their pinned URLs in the manifest and consent page, rebuild the ZIP and recheck the unauthenticated URLs.
