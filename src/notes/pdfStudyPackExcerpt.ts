import { looksLikeCopiedQuestionList, type PdfStudyPlan } from './pdfStudyNoteCoverage';
import type { PdfStudyRunInput } from './pdfStudyNoteRun';

export const REVIEWED_PDF_EXCERPT_MARKER = '<!-- StudyFlow PDF text excerpt -->';

export type PdfStudyPackMode = 'study' | 'transcription';
export type PdfStudyPackDisposition = 'include' | 'exclude';
export type PdfStudyPackPage = {
  readonly key: string;
  readonly label: string;
  readonly text: string;
  readonly questionList: boolean;
};

export function pdfStudyPackPageKey(sourceId: string, pageNumber: number): string {
  return JSON.stringify([sourceId, pageNumber]);
}

/** Local snapshot only. No model, storage, inferred syllabus binding, or semantic coverage. */
export function createPdfStudyPackCatalog(sources: PdfStudyRunInput['sources'], inventory: PdfStudyPlan) {
  const sourcePages = new Map(sources.map(source => [source.sourceId, {
    version: source.sourceVersion,
    byPage: new Map(source.pages.map(page => [page.pageNumber, page])),
  }]));
  const reviewable: PdfStudyPackPage[] = [];
  let blank = 0;
  let uninspected = 0;
  let unavailable = 0;
  for (const {ref, status} of inventory.pages) {
    if (status === 'blank') { blank++; continue; }
    if (status === 'not_selected') { uninspected++; continue; }
    if (status !== 'ready') { unavailable++; continue; }
    const source = sourcePages.get(ref.sourceId);
    const page = source?.version === ref.sourceVersion ? source.byPage.get(ref.pageNumber) : undefined;
    if (page?.textState !== 'text' || !page.text?.trim()) { unavailable++; continue; }
    reviewable.push({
      key: pdfStudyPackPageKey(ref.sourceId, ref.pageNumber),
      label: `PDF ${ref.sourceNumber}, viewer page ${ref.pageNumber}`,
      text: page.text,
      questionList: looksLikeCopiedQuestionList([page.text]),
    });
  }
  return {runId: inventory.runId, total: inventory.pages.length, reviewable, blank, uninspected, unavailable};
}

export function buildReviewedPdfStudyExcerpt(
  catalog: ReturnType<typeof createPdfStudyPackCatalog>,
  mode: PdfStudyPackMode,
  decisions: ReadonlyMap<string, PdfStudyPackDisposition>,
) {
  const included: PdfStudyPackPage[] = [];
  let excluded = 0;
  let questionLists = 0;
  let unreviewed = 0;
  for (const page of catalog.reviewable) {
    if (mode === 'study' && page.questionList) { questionLists++; continue; }
    const decision = decisions.get(page.key);
    if (decision === 'include') included.push(page);
    else if (decision === 'exclude') excluded++;
    else unreviewed++;
  }
  return {
    included, excluded, questionLists, unreviewed,
    partial: included.length < catalog.total,
    // Adopt the textarea's LF representation once, for both preview and copy.
    // Preserve raw extracted pages and their identity/ranges; PDF labels stay local.
    text: included.length ? REVIEWED_PDF_EXCERPT_MARKER + '\n\n' + included
      .map(page => `### ${page.label}\n\n${page.text.replace(/\r\n?/gu, '\n')}`).join('\n\n') : '',
  };
}
