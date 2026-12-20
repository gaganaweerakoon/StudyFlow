import { parseInteractiveSpec } from './interactiveSchema';
import type { ChatEvent, ChatRequest, TokenUsage } from './protocol';

const widgetFence = /^[ \t]{0,3}(`{3,}|~{3,})(?:pip-interactive|interactive)[ \t]*\r?$/gim;
const anyCompleteFence = /^[ \t]{0,3}(`{3,}|~{3,})[^\n]*\n[\s\S]*?^[ \t]{0,3}\1[ \t]*\r?$/gm;

export const interactiveFallback = 'I couldn’t generate a working interactive diagram. Use Regenerate reply to try again.';

export function inspectInteractiveReply(text: string) {
  const fenced = [...text.matchAll(widgetFence)];
  const widgets: string[] = [];
  let invalid = false;
  for (const match of fenced) {
    const body = text.slice(match.index + match[0].length + 1);
    const close = new RegExp(`^[ \\t]{0,3}${match[1][0]}{${match[1].length},}[ \\t]*\\r?$`, 'm').exec(body);
    const spec = close ? parseInteractiveSpec(body.slice(0, close.index).trim()) : null;
    if (close && spec?.controls.length && (spec.visual || spec.readouts.length || spec.states.length)) {
      widgets.push(`${match[0]}\n${body.slice(0, close.index)}${close[0]}`);
    } else {
      invalid = true;
    }
  }
  // Fenced source-code examples remain available to users asking about code.
  const prose = text.replace(anyCompleteFence, '');
  const rawWidget = /<script\b/i.test(prose) && /<(?:input|svg|canvas)\b/i.test(prose);
  return { invalid: invalid || rawWidget, widgets };
}

/**
 * This is a narrow recognition rule, not a Markdown parser. Only replace one
 * top-level, isolated widget block with exact and independently clear bounds.
 * Other structures keep the existing whole-reply repair/fallback behavior.
 */
export function isolateMalformedInteractiveFence(text: string) {
  if (text.length > 65_000) return;
  // Count apparent fence lines, including differently indented/labeled ones,
  // before considering the one supported opening/closing pair.
  const markers = [...text.matchAll(/^[ \t]*(?:`{3,}|~{3,})[^\n]*/gm)];
  if (markers.length !== 2) return;
  const [open, close] = markers;
  const marker = /^(```|~~~)(?:pip-interactive|interactive)[ \t]*\r?$/i.exec(open[0])?.[1];
  if (!marker || (open.index > 0 && text[open.index - 1] !== '\n') || text[close.index - 1] !== '\n' ||
      close[0].replace(/[ \t]*\r?$/u, '') !== marker) return;
  const bodyStart = open.index + open[0].length + 1;
  const body = text.slice(bodyStart, close.index);
  // Includes a nested/quoted fence-looking token that the line scan didn't see.
  if (/`{3,}|~{3,}/u.test(body)) return;
  const spec = parseInteractiveSpec(body.trim());
  if (spec?.controls.length && (spec.visual || spec.readouts.length || spec.states.length)) return;
  const before = text.slice(0, open.index);
  const end = close.index + close[0].replace(/\r$/u, '').length;
  const after = text.slice(end);
  const separated = (!before || /(?:\r?\n){2}$/u.test(before)) &&
    (!after.trim() || /^(?:\r?\n){2}/u.test(after));
  const prose = before + after;
  // Keep Markdown in the usual renderer. Decline mixed/unfenced widget data
  // or raw tags rather than trying to find the edge of those structures.
  if (!separated || !prose.trim() ||
      /`{3,}|~{3,}|<[!?/A-Za-z]|"[^"\n]*"\s*:|^[ \t]*(?:>+[ \t]*)?[\[{][ \t]*[\r\n]/mu.test(prose)) return;
  return { before, after };
}

export async function repairInteractiveReply(
  request: ChatRequest,
  stream: (request: ChatRequest) => AsyncIterable<ChatEvent>,
): Promise<{ text: string; usage?: TokenUsage }> {
  let text = '';
  let usage: TokenUsage | undefined;
  try {
    for await (const event of stream({
      ...request,
      workspaceActions: false,
      allowedTools: [],
      clientContext: [
        request.clientContext,
        'Regenerate the requested interactive explanation as exactly one fenced pip-interactive JSON block. Use the original problem data. Use controls and safeMath expressions for the graph and calculations. Do not output HTML, JavaScript, or prose.',
      ].filter(Boolean).join('\n'),
    })) {
      if (event.type === 'text') text += event.text;
      if (event.type === 'usage') usage = event.usage;
      if (event.type === 'error' || text.length > 65_000) break;
      if (event.type === 'done' && !event.truncated) {
        const result = inspectInteractiveReply(text);
        if (!result.invalid && result.widgets.length === 1) return { text: result.widgets[0], usage };
        break;
      }
    }
  } catch {
    // Provider errors fall back to the retry message below.
  }
  return { text: interactiveFallback, usage };
}
