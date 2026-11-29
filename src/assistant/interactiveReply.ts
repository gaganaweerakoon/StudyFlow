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
