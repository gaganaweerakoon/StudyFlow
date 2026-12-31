# Shared Pip chat and composer redesign

pricklyDev · [#151](https://github.com/gaganaweerakoon/StudyFlow/issues/151) · lane motion

## Startup prompt

Work independently on work/app-motion. Fetch origin, resume the latest pushed work and read [contracts](README.md) and [AGENTS.md](../../AGENTS.md). Own the decisions and implementation below through verification. Do not wait for another engineer.

Continue the Conversation fixture. Own both AssistantChat entry points, shared chat components, styles and compact layout. Redesign bubbles, Markdown, code, math, message actions, navigation, history, empty states, study tools, attachment previews and the growing composer using shadcn/ui. Remove provider badges and redundant status labels. Keep temporary chat, keyboard controls, streaming and error recovery accessible. Use theme tokens and reduced motion.

Mount #150 TurnActivity and SentAttachments in the shared thread. This supersedes earlier requests to #152 to edit AssistantChat. Export a detached variant with settings omitted for #152. Use fixture data locally until production events arrive. Verify 360px, 600px and desktop layouts in light, dark and custom themes with long content and keyboard-only controls.

Run [verification](verification.md) and node scripts/next/ownership.mjs after committing. Push your branch and update the draft PR to integration/next with test evidence and limitations. Reference #151.
