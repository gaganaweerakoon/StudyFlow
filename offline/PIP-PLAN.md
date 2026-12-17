# Pip in StudyFlow Offline

## Release scope

The Windows workspace should open directly from local SQLite. Planner, Focus, Tasks, Goals and database import must remain usable without a network connection or API key. Keep the regular app unchanged on main.

Pip can use Gemini over the native HTTPS client. Keep the Gemini key in a separate Windows credential entry. The assistant can send prompts, relevant context and attachments when configured. Keep automatic suggestions on opening a blank chat off. Review optional check-ins in Settings before enabling them. Do not add Calendar publishing, Drive, account login, or mobile delivery.

## Work and acceptance checks

1. Desktop integration. Restore the floating companion, AI Assistant, command palette action, chat history and Settings → AI & Usage. Confirm no login or cloud synchronization is launched.
2. Chat experience. Provide a working route to key setup. Distinguish a configured key, a successful response, a failed request and a disconnected device.
3. Provider reliability. Show safe guidance for incorrect credentials and permission errors. Respect structured retry delays without exposing raw error payloads or silently resending messages.
4. Independent verification. Check the native command list, WebView network policy, key isolation, local import and overnight sleep migration.
5. Release review. Run the native provider tests, launch the Windows binary on a clean runner, open Pip without a key, inspect settings and restore a synthetic SQLite workspace. A live prompt needs a configured Gemini key and is a separate acceptance check.

## Next improvements

- Give Pip a local answer for “What should I study now?” using the current session, pending linked task and next class. Show the recording link when saved. Keep completion changes explicit.
- Add a preview of the workspace context for the next Gemini message, with switches for notes, history and attachments. Keep secrets out of the preview and the request.
- Offer a missed-lesson recovery preview that checks replay limits, prerequisites, sleep, free time and class times. Apply only after confirmation and support undo.
