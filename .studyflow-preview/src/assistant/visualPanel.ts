import { parseInteractiveSpec, type InteractiveSpec } from './interactiveSchema';
import { normalizeMarkdownForDisplay } from './markdownNormalize';
import { sanitizeSvgDiagram } from './svgDiagram';

export interface PipVisualArtifact {
  id: string;
  messageId: string;
  kind: 'interactive' | 'svg';
  title: string;
  subtitle?: string;
  spec?: InteractiveSpec;
  svgMarkup?: string;
}

const AUTO_OPEN_STORAGE_KEY = 'studyflow.pip.visualWindowAutoOpen.v1';

/**
 * Deterministic FNV-1a 32-bit hash so inline markdown code blocks and
 * conversation-level visual extraction always produce the exact same ID,
 * even when a reply is split across multiple chat bubbles.
 */
function hashVisualPayload(payload: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < payload.length; i += 1) {
    hash ^= payload.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(36);
}

export function buildVisualArtifactId(
  messageId: string,
  kind: 'interactive' | 'svg',
  rawCode: string,
): string {
  return `${messageId}:${kind}:${hashVisualPayload(rawCode.trim())}`;
}

function extractSvgTitle(svgMarkup: string): string {
  const titleMatch = svgMarkup.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const cleaned = titleMatch?.[1]?.replace(/\s+/g, ' ').trim();
  if (cleaned && cleaned.length <= 80) return cleaned;
  return 'SVG Diagram';
}

const FENCED_BLOCK_RE = /(?:^|\n)([`~]{3,})([^\n]*)\n([\s\S]*?)\n\1(?=\n|$)/g;

export function extractMessageVisuals(
  messageId: string,
  markdown: string,
): PipVisualArtifact[] {
  if (!markdown || !markdown.trim()) return [];
  const normalized = normalizeMarkdownForDisplay(markdown).replace(/\r\n?/g, '\n');
  const visuals: PipVisualArtifact[] = [];
  const seenIds = new Set<string>();

  FENCED_BLOCK_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = FENCED_BLOCK_RE.exec(normalized)) !== null) {
    const info = (match[2] ?? '').trim().toLowerCase().split(/\s+/)[0] ?? '';
    const rawCode = (match[3] ?? '').trim();
    if (!rawCode) continue;

    if (info === 'pip-interactive' || info === 'interactive') {
      const spec = parseInteractiveSpec(rawCode);
      if (!spec) continue;
      const id = buildVisualArtifactId(messageId, 'interactive', rawCode);
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      visuals.push({
        id,
        messageId,
        kind: 'interactive',
        title: spec.title,
        subtitle: spec.subtitle,
        spec,
      });
      continue;
    }

    const isExplicitSvg = info === 'svg';
    const looksLikeSvg =
      (info === 'xml' || info === 'html' || !info) &&
      /^(?:<\?xml[\s\S]*?\?>\s*)?<svg(?=[\s>])/i.test(rawCode);
    if ((isExplicitSvg || looksLikeSvg) && /<\/svg>\s*$/i.test(rawCode)) {
      const sanitized = sanitizeSvgDiagram(rawCode);
      if (!sanitized) continue;
      const id = buildVisualArtifactId(messageId, 'svg', rawCode);
      if (seenIds.has(id)) continue;
      seenIds.add(id);
      visuals.push({
        id,
        messageId,
        kind: 'svg',
        title: extractSvgTitle(sanitized),
        svgMarkup: rawCode,
      });
    }
  }

  return visuals;
}

export function extractConversationVisuals(
  messages: ReadonlyArray<{
    id: string;
    role: string;
    text: string;
    state?: string;
  }>,
): PipVisualArtifact[] {
  const results: PipVisualArtifact[] = [];
  for (const message of messages) {
    if (message.role !== 'assistant' || message.state === 'streaming' || !message.text) {
      continue;
    }
    const items = extractMessageVisuals(message.id, message.text);
    if (items.length) results.push(...items);
  }
  return results;
}

export function readVisualWindowAutoOpen(): boolean {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    return window.localStorage.getItem(AUTO_OPEN_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function writeVisualWindowAutoOpen(enabled: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(AUTO_OPEN_STORAGE_KEY, enabled ? '1' : '0');
  } catch {
    // Ignore storage quota / privacy mode errors
  }
}
