import type { ChatMessage } from './AssistantContext';
import { recent, snapshot } from './outbound';
import { splitWorkspaceResponse } from './workspaceEdit';

export const continuePrompt = 'Continue the unfinished explanation from the last visible step. Avoid repeating earlier sections. If a diagram was incomplete, provide a new complete diagram.';

// Display prose before an incomplete widget without exposing its partial JSON or SVG.
// Never interpret a tool fragment as a resumable answer.
export function partialProse(raw: string): string {
  const { text, commands } = splitWorkspaceResponse(raw, true);
  if (commands.length || !text.trim() || text.trimStart().startsWith('{')) return '';
  const fences = [...text.matchAll(/^[ \t]*(`{3,}|~{3,})([^\n]*)$/gm)];
  let open: RegExpMatchArray | undefined;
  for (const fence of fences) {
    if (!open) open = fence;
    else if (!fence[2].trim() && fence[1][0] === open[1][0] && fence[1].length >= open[1].length) open = undefined;
  }
  if (open && /^(?:svg|pip-|interactive|json)/i.test(open[2].trim())) {
    return text.slice(0, open.index).trim();
  }
  return text.trim();
}

// Reuse the outbound history exclusions and redaction. Never send an attachment,
// earlier thread, source note or workspace projection with Continue.
export function continuationSnapshot(messages: ChatMessage[], id: string) {
  const reply = messages.at(-1), question = messages.at(-2);
  if (!reply || reply.id !== id || reply.role !== 'assistant' || !reply.partialReply ||
      reply.state !== 'stopped' || !reply.text.trim() || !question || question.role !== 'user' ||
      question.turnContext?.boundTask || question.turnContext?.practiceQuizId ||
      question.commandSourceId || reply.savePending || reply.actionLinks?.length) return;
  const history = recent([question, { ...reply, state: 'complete', text: reply.text.slice(-6000) }]);
  if (history.length !== 2 || history[0].role !== 'user' || history[1].role !== 'assistant') return;
  return snapshot({ prompt: continuePrompt, history });
}
