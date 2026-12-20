export type NoteFormatAction =
  | { type: 'style'; style: 'normal' | 'h1' | 'h2' | 'h3' | 'quote' }
  | { type: 'bold' }
  | { type: 'italic' }
  | { type: 'underline' }
  | { type: 'strike' }
  | { type: 'code' }
  | { type: 'textColor'; color: string }
  | { type: 'highlight'; color: string }
  | { type: 'align'; align: 'left' | 'center' | 'right' | 'justify' }
  | { type: 'bulletList' }
  | { type: 'orderedList' }
  | { type: 'checklist' }
  | { type: 'indent' }
  | { type: 'outdent' }
  | { type: 'insertImage'; alt: string; src: string }
  | { type: 'insertLink'; label: string; url: string }
  | { type: 'insertTable'; rows: number; cols: number }
  | { type: 'insertEquation'; latex: string; display: 'inline' | 'block' }
  | { type: 'insertText'; text: string }
  | { type: 'changeCase'; upper: boolean }
  | { type: 'insertDivider' }
  | { type: 'insertCallout'; kind: 'info' | 'tip' | 'warning' | 'note'; text?: string };

export interface NoteEditResult {
  content: string;
  selectionStart: number;
  selectionEnd: number;
}

export interface NoteHistoryState {
  past: string[];
  present: string;
  future: string[];
}

export const MAX_NOTE_HISTORY = 100;
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function createNoteHistory(initial: string): NoteHistoryState {
  return { past: [], present: initial, future: [] };
}

export function pushNoteHistory(state: NoteHistoryState, next: string): NoteHistoryState {
  if (next === state.present) return state;
  const past = [...state.past, state.present].slice(-MAX_NOTE_HISTORY);
  return { past, present: next, future: [] };
}

export function undoNoteHistory(state: NoteHistoryState): NoteHistoryState {
  if (state.past.length === 0) return state;
  const previous = state.past[state.past.length - 1];
  return {
    past: state.past.slice(0, -1),
    present: previous,
    future: [state.present, ...state.future].slice(0, MAX_NOTE_HISTORY),
  };
}

export function redoNoteHistory(state: NoteHistoryState): NoteHistoryState {
  if (state.future.length === 0) return state;
  const [next, ...rest] = state.future;
  return {
    past: [...state.past, state.present].slice(-MAX_NOTE_HISTORY),
    present: next,
    future: rest,
  };
}

function getLineBounds(content: string, start: number, end: number) {
  const safeStart = Math.max(0, Math.min(start, content.length));
  const safeEnd = Math.max(safeStart, Math.min(end, content.length));
  const lineStart = content.lastIndexOf('\n', Math.max(0, safeStart - 1)) + 1;
  const nextNewline = content.indexOf('\n', safeEnd);
  const lineEnd = nextNewline === -1 ? content.length : nextNewline;
  return { lineStart, lineEnd, safeStart, safeEnd };
}

function wrapInline(
  content: string,
  start: number,
  end: number,
  prefix: string,
  suffix: string,
  placeholder: string,
): NoteEditResult {
  const safeStart = Math.max(0, Math.min(start, content.length));
  const safeEnd = Math.max(safeStart, Math.min(end, content.length));
  const selected = content.slice(safeStart, safeEnd);

  // Toggle off if already wrapped directly inside prefix/suffix
  if (
    safeStart >= prefix.length &&
    content.slice(safeStart - prefix.length, safeStart) === prefix &&
    content.slice(safeEnd, safeEnd + suffix.length) === suffix
  ) {
    const next =
      content.slice(0, safeStart - prefix.length) +
      selected +
      content.slice(safeEnd + suffix.length);
    return {
      content: next,
      selectionStart: safeStart - prefix.length,
      selectionEnd: safeEnd - prefix.length,
    };
  }

  const inner = selected || placeholder;
  const replacement = `${prefix}${inner}${suffix}`;
  const next = content.slice(0, safeStart) + replacement + content.slice(safeEnd);
  return {
    content: next,
    selectionStart: safeStart + prefix.length,
    selectionEnd: safeStart + prefix.length + inner.length,
  };
}

function transformSelectedLines(
  content: string,
  start: number,
  end: number,
  mapper: (line: string, index: number) => string,
): NoteEditResult {
  const { lineStart, lineEnd } = getLineBounds(content, start, end);
  const block = content.slice(lineStart, lineEnd);
  const lines = block.split('\n');
  const nextBlock = lines.map(mapper).join('\n');
  const next = content.slice(0, lineStart) + nextBlock + content.slice(lineEnd);
  return {
    content: next,
    selectionStart: lineStart,
    selectionEnd: lineStart + nextBlock.length,
  };
}

export function applyNoteEditAction(
  content: string,
  selectionStart: number,
  selectionEnd: number,
  action: NoteFormatAction,
): NoteEditResult {
  const start = Math.max(0, Math.min(selectionStart, content.length));
  const end = Math.max(start, Math.min(selectionEnd, content.length));
  const selected = content.slice(start, end);

  switch (action.type) {
    case 'changeCase':
    case 'insertText': {
      const text = action.type === 'insertText' ? action.text :
        action.upper ? selected.toLocaleUpperCase() : selected.toLocaleLowerCase();
      return { content:content.slice(0,start)+text+content.slice(end),
        selectionStart:action.type==='insertText'?start+text.length:start, selectionEnd:start+text.length };
    }
    case 'bold':
      return wrapInline(content, start, end, '**', '**', 'bold text');
    case 'italic':
      return wrapInline(content, start, end, '*', '*', 'italic text');
    case 'underline':
      return wrapInline(content, start, end, '++', '++', 'underlined text');
    case 'strike':
      return wrapInline(content, start, end, '~~', '~~', 'strikethrough');
    case 'code':
      if (selected.includes('\n')) {
        const replacement = `\n\`\`\`\n${selected}\n\`\`\`\n`;
        return {
          content: content.slice(0, start) + replacement + content.slice(end),
          selectionStart: start + 5,
          selectionEnd: start + 5 + selected.length,
        };
      }
      return wrapInline(content, start, end, '`', '`', 'code');
    case 'textColor': {
      const hex = HEX_COLOR_RE.test(action.color) ? action.color : '#DC143C';
      return wrapInline(content, start, end, `[color=${hex}]`, '[/color]', 'colored text');
    }
    case 'highlight': {
      const hex = HEX_COLOR_RE.test(action.color) ? action.color : '#FACC15';
      return wrapInline(content, start, end, `[hl=${hex}]`, '[/hl]', 'highlighted text');
    }
    case 'style': {
      const prefixMap = {
        normal: '',
        h1: '# ',
        h2: '## ',
        h3: '### ',
        quote: '> ',
      };
      const targetPrefix = prefixMap[action.style];
      return transformSelectedLines(content, start, end, (line) => {
        const cleaned = line.replace(/^(?:#{1,6}\s+|>\s+)/, '');
        return `${targetPrefix}${cleaned || (action.style === 'normal' ? '' : 'Heading')}`;
      });
    }
    case 'align': {
      return transformSelectedLines(content, start, end, (line) => {
        const cleaned = line.replace(/^\[align=(?:left|center|right|justify)\]\s*/, '');
        if (action.align === 'left') return cleaned;
        return `[align=${action.align}] ${cleaned}`;
      });
    }
    case 'bulletList': {
      return transformSelectedLines(content, start, end, (line) => {
        if (/^\s*[-*]\s+(?!\[[ xX]\])/.test(line)) return line.replace(/^(\s*)[-*]\s+/, '$1');
        return `- ${line.replace(/^\s*(?:\d+\.\s+|[-*]\s+\[[ xX]\]\s+)/, '')}`;
      });
    }
    case 'orderedList': {
      return transformSelectedLines(content, start, end, (line, idx) => {
        if (/^\s*\d+\.\s+/.test(line)) return line.replace(/^(\s*)\d+\.\s+/, '$1');
        return `${idx + 1}. ${line.replace(/^\s*[-*]\s+(?:\[[ xX]\]\s+)?/, '')}`;
      });
    }
    case 'checklist': {
      return transformSelectedLines(content, start, end, (line) => {
        if (/^\s*-\s+\[[ xX]\]\s+/.test(line)) return line.replace(/^(\s*)-\s+\[[ xX]\]\s+/, '$1');
        return `- [ ] ${line.replace(/^\s*(?:[-*]\s+|\d+\.\s+)/, '')}`;
      });
    }
    case 'indent':
      return transformSelectedLines(content, start, end, (line) => `  ${line}`);
    case 'outdent':
      return transformSelectedLines(content, start, end, (line) => line.replace(/^(?: {1,2}|\t)/, ''));
    case 'insertImage': {
      const safeAlt = (action.alt || 'Image').replace(/[\[\]]/g, '');
      const snippet = `\n![${safeAlt}](${action.src})\n`;
      const next = content.slice(0, start) + snippet + content.slice(end);
      return { content: next, selectionStart: start + snippet.length, selectionEnd: start + snippet.length };
    }
    case 'insertLink': {
      const label = action.label.trim() || selected || 'Link';
      const url = action.url.trim() || 'https://';
      const snippet = `[${label}](${url})`;
      const next = content.slice(0, start) + snippet + content.slice(end);
      return { content: next, selectionStart: start + 1, selectionEnd: start + 1 + label.length };
    }
    case 'insertTable': {
      const cols = Math.max(1, Math.min(50, Math.floor(action.cols)));
      const rows = Math.max(1, Math.min(200, Math.floor(action.rows)));
      const header = `| ${Array.from({ length: cols }, (_, i) => `Column ${i + 1}`).join(' | ')} |`;
      const divider = `| ${Array.from({ length: cols }, () => '---').join(' | ')} |`;
      const body = Array.from(
        { length: rows },
        (_, r) => `| ${Array.from({ length: cols }, (_, c) => `R${r + 1}C${c + 1}`).join(' | ')} |`,
      ).join('\n');
      const snippet = `\n${header}\n${divider}\n${body}\n`;
      const next = content.slice(0, start) + snippet + content.slice(end);
      return { content: next, selectionStart: start + snippet.length, selectionEnd: start + snippet.length };
    }
    case 'insertEquation': {
      const expr = action.latex.trim() || selected || 'E = mc^2';
      const snippet = action.display === 'block' ? `\n$$\n${expr}\n$$\n` : `$${expr}$`;
      const next = content.slice(0, start) + snippet + content.slice(end);
      const offset = action.display === 'block' ? 4 : 1;
      return { content: next, selectionStart: start + offset, selectionEnd: start + offset + expr.length };
    }
    case 'insertDivider': {
      const snippet = '\n\n---\n\n';
      const next = content.slice(0, start) + snippet + content.slice(end);
      return { content: next, selectionStart: start + snippet.length, selectionEnd: start + snippet.length };
    }
    case 'insertCallout': {
      const tag = action.kind.toUpperCase();
      const body = action.text?.trim() || selected || 'Key study note or reminder';
      const snippet = `\n> [!${tag}]\n> ${body.split('\n').join('\n> ')}\n`;
      const next = content.slice(0, start) + snippet + content.slice(end);
      return { content: next, selectionStart: start + snippet.length, selectionEnd: start + snippet.length };
    }
  }
}

export interface ActiveNoteFormats {
  style: 'normal' | 'h1' | 'h2' | 'h3' | 'quote';
  align: 'left' | 'center' | 'right' | 'justify';
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
  code: boolean;
  bulletList: boolean;
  orderedList: boolean;
  checklist: boolean;
}

export function detectActiveFormats(
  content: string,
  selectionStart: number,
  selectionEnd: number,
): ActiveNoteFormats {
  const { lineStart, lineEnd, safeStart, safeEnd } = getLineBounds(content, selectionStart, selectionEnd);
  const line = content.slice(lineStart, lineEnd);
  const aroundStart = Math.max(0, safeStart - 4);
  const aroundEnd = Math.min(content.length, safeEnd + 4);
  const around = content.slice(aroundStart, aroundEnd);

  const alignMatch = /^\[align=(left|center|right|justify)\]/.exec(line);
  const stripped = alignMatch ? line.slice(alignMatch[0].length).trimStart() : line;

  let style: ActiveNoteFormats['style'] = 'normal';
  if (/^###\s+/.test(stripped)) style = 'h3';
  else if (/^##\s+/.test(stripped)) style = 'h2';
  else if (/^#\s+/.test(stripped)) style = 'h1';
  else if (/^>\s+/.test(stripped)) style = 'quote';

  return {
    style,
    align: (alignMatch?.[1] as ActiveNoteFormats['align']) ?? 'left',
    bold: /\*\*[^*]+\*\*/.test(around) || (content.slice(safeStart - 2, safeStart) === '**' && content.slice(safeEnd, safeEnd + 2) === '**'),
    italic: (content.slice(safeStart - 1, safeStart) === '*' && content.slice(safeEnd, safeEnd + 1) === '*') && content.slice(safeStart - 2, safeStart) !== '**',
    underline: content.slice(safeStart - 2, safeStart) === '++' && content.slice(safeEnd, safeEnd + 2) === '++',
    strike: content.slice(safeStart - 2, safeStart) === '~~' && content.slice(safeEnd, safeEnd + 2) === '~~',
    code: content.slice(safeStart - 1, safeStart) === '`' && content.slice(safeEnd, safeEnd + 1) === '`',
    bulletList: /^\s*[-*]\s+(?!\[[ xX]\])/.test(stripped),
    orderedList: /^\s*\d+\.\s+/.test(stripped),
    checklist: /^\s*-\s+\[[ xX]\]\s+/.test(stripped),
  };
}
