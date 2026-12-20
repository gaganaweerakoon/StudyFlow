import type { ChatTurn } from './protocol';

const maxTurns = 16;
const maxHistoryCharacters = 24_000;
const maxTurnCharacters = 6_000;

type CommandHistoryRow = ChatTurn & {
  state?: string;
  commandInput?: string;
  localCommand?: boolean;
  recallLinks?: readonly unknown[];
};

function isUserCommand(row: CommandHistoryRow | undefined, name: RegExp) {
  return row?.role === 'user' && name.test(row.commandInput ?? row.text);
}

/** Identify legacy raw memory instructions even before commandInput was persisted. */
export function isExplicitMemoryInstruction(row: CommandHistoryRow) {
  return isUserCommand(row, /^\s*\/(?:remember|forget)(?:\s|$)/i);
}

const isRecallInstruction = (row: CommandHistoryRow | undefined) => isUserCommand(row, /^\s*\/recall(?:\s|$)/i);

export function replyHistory(
  messages: readonly CommandHistoryRow[],
): ChatTurn[] {
  let remaining = maxHistoryCharacters;
  const recent: ChatTurn[] = [];
  for (let index = messages.length - 1; index >= 0 && recent.length < maxTurns && remaining > 0; index--) {
    const message = messages[index];
    const { role, text, state } = message;
    // Local recall may contain copied conversation text from older versions.
    // Keep identified recall turns off the provider path even after reload.
    if (isExplicitMemoryInstruction(message) || isRecallInstruction(message) ||
        (role === 'assistant' && (message.recallLinks !== undefined ||
          (message.localCommand && isRecallInstruction(messages[index - 1]))))) continue;
    if (!text.trim() || (role === 'assistant' && state !== 'complete')) continue;
    const limit = Math.min(maxTurnCharacters, remaining);
    const excerpt = text.length <= limit ? text : text.slice(0, limit - 1) + '…';
    recent.push({ role, text: excerpt });
    remaining -= excerpt.length;
  }
  return recent.reverse();
}
