import { splitSyllabus } from './syllabusParsing';

export interface SyllabusMarkdownPage {
  number: number;
  markdown: string;
  needsRecovery: boolean;
  numberedRows?: { code: string; title: string }[];
}

export function hasBrokenPdfText(text: string, font?: string) {
  if (/[\uFFFD\p{Co}\u0000-\u0008\u000B\u000C\u000E-\u001F]/u.test(text) || /(?:\(cid:\d+\)\s*){2,}/i.test(text)) {
    return true;
  }
  // Catch UTF-8 bytes mis-decoded as single-byte Latin encodings across scripts.
  if ((text.match(/(?:Ã[\u0080-\u00BF]|â[\u0080-\u00BF]{1,2}|à[\u00A0-\u00BF][\u0080-\u00BF])/gu)?.length ?? 0) >= 2) {
    return true;
  }
  const family = font?.toLowerCase().replace(/[^a-z]/g, '') ?? '';
  // Some legacy fonts draw a non-Latin script using Latin code points.
  const legacy = /fmabhaya|fmmalithi|fmbindumathi|dlmanel|dllis|bamini|krutidev|kruti/.test(family);
  if (legacy && /[a-z]{2}/i.test(text) && !/[^\p{Script=Latin}\p{Script=Common}\p{Script=Inherited}]/u.test(text)) return true;
  return (text.match(/[a-z][%^¾½¼¦§¨©ª«¬®¯°±²³´µ¶·¸¹º»¿](?=[a-z])/gi)?.length ?? 0) >= 2;
}

export function pageMarkdown(page: SyllabusMarkdownPage) {
  return '<!-- PDF page ' + page.number + ' -->\n\n' + page.markdown.trim();
}

export function syllabusMarkdownBatches(pages: SyllabusMarkdownPage[], limit = 22_000) {
  const batches: { pages: number[]; markdown: string }[] = [];
  for (const page of pages) {
    const marker = pageMarkdown({ ...page, markdown: '' });
    const text = page.markdown.trim();
    const sections = text ? splitSyllabus(text, Math.max(1, limit - marker.length)) : [''];
    for (const section of sections) {
      const markdown = marker + section;
      const previous = batches.at(-1);
      if (previous && previous.markdown.length + markdown.length + 2 <= limit) {
        if (previous.pages.at(-1) !== page.number) previous.pages.push(page.number);
        previous.markdown += '\n\n' + markdown;
      } else {
        batches.push({ pages: [page.number], markdown });
      }
    }
  }
  return batches;
}
