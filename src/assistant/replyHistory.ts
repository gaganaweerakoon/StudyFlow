import type { ChatTurn } from './protocol';

const maxTurns = 16;
const maxHistoryCharacters = 24_000;
const maxTurnCharacters = 6_000;

export function replyHistory(
  messages: readonly (ChatTurn & { state?: string })[],
): ChatTurn[] {
  let remaining = maxHistoryCharacters;
  const recent: ChatTurn[] = [];
  for (let index = messages.length - 1; index >= 0 && recent.length < maxTurns && remaining > 0; index--) {
    const { role, text, state } = messages[index];
    if (!text.trim() || (role === 'assistant' && state !== 'complete')) continue;
    const limit = Math.min(maxTurnCharacters, remaining);
    const excerpt = text.length <= limit ? text : text.slice(0, limit - 1) + '…';
    recent.push({ role, text: excerpt });
    remaining -= excerpt.length;
  }
  return recent.reverse();
}
