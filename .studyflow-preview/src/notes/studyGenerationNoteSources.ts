import { REVIEWED_PDF_EXCERPT_MARKER } from './pdfStudyPackExcerpt';
import type { NoteItem } from '../types/studyflow';
import type { StudyGenerationScopeInput, StudyGenerationPdfInput } from './studyGenerationScope';

type NoteProjection = Pick<NoteItem, 'id' | 'content' | 'pdf' | 'attachments'>;
const pdfPageMarker = /<!--\s*(?:PDF\s+)?Page\s+\d+\s*-->/iu;

/** Local legacy-note projection only. Does not read attachments, parse PDF bytes, or infer page count. */
export function projectStudyGenerationNote(note: NoteProjection, snapshotVersion: string): StudyGenerationScopeInput {
  const pdfs: StudyGenerationPdfInput[] = [];
  if (note.pdf) {
    const prepared = note.pdf.pages;
    // Canonical preparePages writes one structured row per viewer position,
    // including placeholders for untexted pages. A legacy/filtered text array
    // without that shape is not usable as viewer-numbered evidence.
    const positional = typeof note.pdf.data === 'string' && note.pdf.data.startsWith('JVBERi0') &&
      Array.isArray(prepared) && prepared.length > 0 &&
      Array.from(prepared).every(page => page?.structured === true);
    pdfs.push({
      sourceId: 'note-reader-cache',
      // The cache does not carry a separate authoritative page count.
      ...(positional && {pages: prepared.map((page, index) => ({
        viewerPage: index + 1,
        text: page.text,
        hasText: page.hasText === true,
        unreliableText: page.unreliableText,
        ocrComplete: page.ocrComplete,
      }))}),
    });
  }
  for (const [index, attachment] of note.attachments.entries()) {
    if (attachment.type !== 'pdf') continue;
    // Old attachment records do not link to the active PDF reader by stable
    // identity. Never match on filename (or send attachment Markdown here).
    pdfs.push({sourceId: 'unverified-pdf-attachment-' + index});
  }
  return {
    noteId: note.id,
    noteVersion: snapshotVersion,
    body: note.content,
    bodyProvenance: pdfs.length > 0 || pdfPageMarker.test(note.content) || note.content.includes(REVIEWED_PDF_EXCERPT_MARKER) ? 'legacy_mixed' : 'note_text',
    pdfs,
  };
}
