/**
 * Centralized Pip command receipts, applied action links, and write-verification helpers.
 */
import type { NavRoute, PipWriteReceipt } from '../domain/workspaceTypes';

export interface AppliedActionLink {
  itemId?: string;
  subjectId?: string;
  route: NavRoute;
  label: string;
}

/** Deduplicates action links by route + itemId + subjectId + label while preserving order. */
export function dedupeActionLinks(links: readonly AppliedActionLink[]): AppliedActionLink[] {
  const seen = new Set<string>();
  const result: AppliedActionLink[] = [];
  for (const link of links) {
    const key = `${link.route}::${link.itemId ?? ''}::${link.subjectId ?? ''}::${link.label}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(link);
  }
  return result;
}

/** Formats a concise receipt summary from applied action labels. */
export function formatAppliedReceiptSummary(actions: readonly string[]): string {
  const cleaned = actions.map((item) => item.trim()).filter(Boolean);
  if (cleaned.length === 0) return '';
  if (cleaned.length === 1) return cleaned[0];
  return `${cleaned[0]} (+${cleaned.length - 1} more)`;
}

/** Verifies whether a persisted durable receipt matches the expected note target and hash. */
export function matchesDurableNoteReceipt(
  receipt: PipWriteReceipt | undefined,
  expectedNoteId: string,
  expectedNoteHash: string,
): boolean {
  return Boolean(
    receipt &&
      receipt.link?.route === 'notes' &&
      receipt.link.itemId === expectedNoteId &&
      receipt.noteHash === expectedNoteHash,
  );
}
