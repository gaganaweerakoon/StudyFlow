# Pip activity, privacy and attachment behavior

leosky-404 · [#150](https://github.com/gaganaweerakoon/StudyFlow/issues/150) · lane pip

## Startup prompt

Work independently on work/pip-intelligence. Fetch origin, resume the latest pushed work and read [contracts](README.md) and [AGENTS.md](../../AGENTS.md). Own the decisions and implementation below through verification. Do not wait for another engineer.

Continue the filtered-send and SendReview work. Own both AssistantContext implementations, provider adapters, review UI and policy, TurnDetails and attachment opening. Replace generic thinking with real lifecycle events, including cancellation, errors and retries. Show no private reasoning. Remove provider branding from chat-facing strings while retaining accurate configuration and disclosure. Default optional review off, respect explicit choices, and preserve consent, selected context and retry boundaries. Use shadcn controls. Open sent images and documents safely with an unavailable state. Keep drafts and prevent duplicate submissions.

Test synthetic filtered requests, retry after failure, opt-in review, restart, missing files and cancellation. Hand off TurnActivity and SentAttachments to #151 for mounting in both chat surfaces. Use a stub consumer until mounted.

Run [verification](verification.md) and node scripts/next/ownership.mjs after committing. Push your branch and update the draft PR to integration/next with test evidence and limitations. Reference #150.
