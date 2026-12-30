import type { PageKey } from '../library';
import { passageScore } from '../search';

// PDF.js labels are optional. Never manufacture a printed number from the array index.
export function pageLabel(page: unknown): string | null {
  if (!page || typeof page !== 'object' || !('printedLabel' in page)) return null;
  const value = page.printedLabel;
  return typeof value === 'string' && value.trim() && value.length <= 64 && !/[\p{Cc}\p{Cf}]/u.test(value)
    ? value : null;
}

export async function readLabels(doc: { numPages: number }) {
  try {
    if ('getPageLabels' in doc && typeof doc.getPageLabels === 'function') {
      const labels: unknown = await doc.getPageLabels();
      if (Array.isArray(labels) && labels.length === doc.numPages)
        return labels.map(printedLabel => pageLabel({ printedLabel }));
    }
  } catch {
    // Malformed label tables must not prevent manual page selection.
  }
  return [];
}

export function printedRequest(topic: string) {
  const match = /(?:\bprinted\s+(?:page|p\.?)|මුද්‍රිත\s+පිටු(?:ව| අංක)?|print(?:ed)?\s+karapu)\s*#?\s*(\d{1,8})(?!\d)/iu.exec(topic);
  return match ? { label: match[1], query: topic.replace(match[0], ' ').trim() } : undefined;
}

export function uncertainty(text: string) {
  if (/(?:\^|\d[eE][+−-]?|\/s)\s*[?□�]|[⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻][?□�]/u.test(text))
    return 'Confirm the faded exponent in the original page before using this passage.';
  if (/[?□�]\s*\d|[+−-]\s*[?□�]/u.test(text))
    return 'Confirm the sign or missing digits in the original page.';
}

type Passage = { key: PageKey; text: string; ref: { start: number; end: number } };

// Score original lines without changing the string used to calculate byte offsets.
// A tie stays a whole-page quote rather than asserting that one line is authoritative.
export function excerpt<T extends Passage>(page: T, topic: string): T {
  if (!topic || !/[\r\n]/.test(page.text)) return page;
  let highest = 0;
  let best: RegExpMatchArray | undefined;
  for (const line of page.text.matchAll(/[^\r\n]+/gu)) {
    const score = passageScore(line[0], topic);
    if (score > highest) {
      highest = score;
      best = line;
    } else if (score === highest) best = undefined;
  }
  if (!best) return page;
  const bytes = new TextEncoder();
  const start = page.ref.start + bytes.encode(page.text.slice(0, best.index)).length;
  const end = start + bytes.encode(best[0]).length;
  return Object.freeze({ ...page, text: best[0], ref: Object.freeze({ ...page.ref, start, end }) });
}
