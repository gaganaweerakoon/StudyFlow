import type { LocalPdfDraftEvidence } from './localPdfReviewLedger';
import { REVIEWED_PDF_EXCERPT_MARKER } from './pdfStudyPackExcerpt';
import {
  resolvePdfStudyNoteDestination, revalidatePdfStudyNoteDestination,
  type PdfStudyNoteDestinationPath, type PdfStudyNoteDestinationScope, type PdfStudyNoteSyllabusSubject,
} from './pdfStudyNoteDestination';

export const REVIEWED_PDF_NOTE_DRAFT_BODY_LIMIT = 120_000;
export const REVIEWED_PDF_NOTE_DRAFT_TITLE_LIMIT = 160;

export interface ReviewedPdfNoteDraftSeed {
  readonly scope: PdfStudyNoteDestinationScope;
  readonly text: string;
  readonly mode: 'study' | 'transcription';
  readonly syntheticCoverage?: Readonly<{used:number;approved:number}>;
  readonly outlineCoverage?: Readonly<{
    approvedPieces:number; usedPieces:number; knownSelectedPages:number; unknownSelectedFiles:number;
  }>;
  readonly includedPages: number;
  readonly inspectedSelectionPages: number;
  readonly unavailablePages: number;
  readonly excludedFiles: number;
  readonly partial: boolean;
  readonly localEvidence?: LocalPdfDraftEvidence;
  readonly suggestedNotesChapter?: PdfStudyNoteDestinationPath;
}

export function canOpenReviewedPdfNoteDraft(text: string) {
  return text.length > 0 && text.length <= REVIEWED_PDF_NOTE_DRAFT_BODY_LIMIT;
}

const normalized = (value: string) => value.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase().normalize('NFC');
type Option = {readonly id: string; readonly label: string};

function unambiguous<T>(items: readonly T[], option: (item: T) => Option): T[] {
  const keys = new Map<string, number>();
  for (const item of items) {
    const key = normalized(option(item).label);
    keys.set(key, (keys.get(key) ?? 0) + 1);
  }
  return items.filter(item => {
    const key = normalized(option(item).label);
    return key && keys.get(key) === 1;
  });
}

export function listReviewedPdfNoteDestinations(subjects: readonly PdfStudyNoteSyllabusSubject[], scope: PdfStudyNoteDestinationScope) {
  const available = subjects.filter(subject => !subject.archived && (!scope.subjectId || scope.subjectId === subject.id));
  const subjectOption = (subject: PdfStudyNoteSyllabusSubject): Option => ({
    id: subject.id, label: subject.code && normalized(subject.code) !== normalized(subject.name)
      ? subject.name + ' (' + subject.code + ')' : subject.name,
  });
  const unitOption = (unit: {id: string; title: string}): Option => ({id: unit.id, label: unit.title});
  return unambiguous(available, subjectOption).map(subject => ({
    ...subjectOption(subject),
    units: unambiguous((subject.units ?? []).filter(unit => !unit.archived), unitOption).map(unit => ({
      ...unitOption(unit),
      chapters: unambiguous(subject.chapters.filter(ch => !ch.archived && ch.unitId === unit.id), unitOption)
        .filter(ch => resolvePdfStudyNoteDestination(subjects, scope, {
          kind: 'explicit', path: {subjectId: subject.id, unitId: unit.id, chapterId: ch.id},
        }).status === 'ready')
        .map(unitOption),
    })).filter(unit => unit.chapters.length > 0),
  })).filter(subject => subject.units.length > 0);
}

export function suggestCurrentReviewedPdfNoteChapter(subjects: readonly PdfStudyNoteSyllabusSubject[],
  scope: PdfStudyNoteDestinationScope, currentNotesChapter: PdfStudyNoteDestinationPath | undefined) {
  if (!currentNotesChapter?.chapterId || currentNotesChapter.subjectId !== scope.subjectId) return;
  const subject = listReviewedPdfNoteDestinations(subjects,scope).find(row=>row.id===currentNotesChapter.subjectId);
  const unit = subject?.units.find(row=>row.id===currentNotesChapter.unitId);
  const chapter = unit?.chapters.find(row=>row.id===currentNotesChapter.chapterId);
  if (!subject || !unit || !chapter) return;
  // A live UI suggestion, deliberately not an explicit destination binding.
  return Object.freeze({path:Object.freeze({subjectId:subject.id,unitId:unit.id,chapterId:chapter.id}),
    display:Object.freeze({subject:subject.label,unit:unit.label,chapter:chapter.label})});
}

export function verifyExplicitReviewedPdfNoteDestination(subjects: readonly PdfStudyNoteSyllabusSubject[],
  scope: PdfStudyNoteDestinationScope, path: PdfStudyNoteDestinationPath) {
  // Only the exact visible unambiguous complete path can be confirmed.
  if (!path.chapterId || !listReviewedPdfNoteDestinations(subjects, scope)
      .find(subject => subject.id === path.subjectId)?.units.find(unit => unit.id === path.unitId)
      ?.chapters.some(chapter => chapter.id === path.chapterId)) return undefined;
  const result = resolvePdfStudyNoteDestination(subjects, scope, {kind: 'explicit', path});
  if (result.status !== 'ready') return undefined;
  const checked = revalidatePdfStudyNoteDestination(subjects, scope, path, result.binding);
  return checked.status === 'ready' ? checked : undefined;
}


export type ReviewedPdfNoteMarkdown =
  | {readonly status: 'blank_title' | 'blank_body' | 'over_limit' | 'destination_unconfirmed'}
  | {readonly status: 'ready'; readonly text: string; readonly hasDestination: boolean; readonly bodyEdited: boolean};

function literalMarkdownLine(value: string): string {
  // Titles and syllabus labels are metadata, not part of the user's authored Markdown.
  // Keep significant joiners used in Indic scripts; controls cannot create a new line/section.
  return value.replace(/[\p{Cc}\p{Cf}\u2028\u2029]/gu, character => /[\u200C\u200D]/u.test(character) ? character : ' ')
    .trim().replace(/([\x21-\x2F\x3A-\x40\x5B-\x60\x7B-\x7E])/gu, '\\$1');
}

/** One deterministic, local, non-persisted artifact. No provider inputs, PDF handles or internal IDs. */
export function prepareReviewedPdfNoteMarkdown(input: {
  readonly seed: ReviewedPdfNoteDraftSeed;
  readonly title: string;
  readonly body: string;
  readonly subjects: readonly PdfStudyNoteSyllabusSubject[];
  readonly selection: PdfStudyNoteDestinationPath;
  readonly confirmed?: ReturnType<typeof verifyExplicitReviewedPdfNoteDestination>;
}): ReviewedPdfNoteMarkdown {
  const {seed, body, subjects, selection, confirmed} = input;
  if (input.title.length > REVIEWED_PDF_NOTE_DRAFT_TITLE_LIMIT || body.length > REVIEWED_PDF_NOTE_DRAFT_BODY_LIMIT)
    return {status: 'over_limit'};
  const title = literalMarkdownLine(input.title);
  if (!title) return {status: 'blank_title'};
  if (!body.trim()) return {status: 'blank_body'};

  let destination = '';
  if (selection.subjectId || selection.unitId || selection.chapterId || confirmed) {
    // Do not quietly drop a partially chosen, changed, archived, or ambiguous path from the artifact.
    const available = listReviewedPdfNoteDestinations(subjects, seed.scope)
      .find(subject => subject.id === selection.subjectId)?.units.find(unit => unit.id === selection.unitId)
      ?.chapters.some(chapter => chapter.id === selection.chapterId);
    if (!confirmed || !available || !selection.chapterId) return {status: 'destination_unconfirmed'};
    const checked = revalidatePdfStudyNoteDestination(subjects, seed.scope, selection, confirmed.binding);
    if (checked.status !== 'ready' || !checked.display.chapter) return {status: 'destination_unconfirmed'};
    destination = [checked.display.subject, checked.display.unit, checked.display.chapter].map(literalMarkdownLine).join(' → ');
  }
  const normalizedBody = body.replace(/\r\n?/gu, '\n');
  const bodyEdited = normalizedBody !== seed.text;
  const local = seed.localEvidence;
  const partialPages = local?.rows.reduce((sum,row)=>sum+(row.partialApproved?.length ?? 0),0) ?? 0;
  const countLine = (local
    ? `Original PDF review: ${seed.includedPages} approved; attempted ${local.coverage.inspected} of ${local.coverage.knownViewerPages} known viewer pages`
    : `Original PDF review: ${seed.includedPages} included of ${seed.inspectedSelectionPages} viewer pages in the inspected selection`) +
    (partialPages ? `; ${partialPages} approved only by text block` : '') +
    (seed.unavailablePages ? `; ${seed.unavailablePages} unavailable` : '') +
    (local?.coverage.capped ? `; ${local.coverage.capped} capped` : '') +
    (local?.coverage.notSelected ? `; ${local.coverage.notSelected} not selected` : '') +
    (local?.coverage.notInspected ? `; ${local.coverage.notInspected} not inspected` : '') +
    (local?.unknownPageTotals ? `; viewer totals unknown for ${local.unknownPageTotals} PDF slots` : '') +
    (seed.excludedFiles ? `; ${seed.excludedFiles} PDF files excluded` : '') + '.';
  const origin = seed.syntheticCoverage ? 'synthetic fixture preview' : seed.outlineCoverage ? 'structured outline' : seed.mode === 'study' ? 'study excerpt' : 'extracted-text transcription';
  const text = [
    REVIEWED_PDF_EXCERPT_MARKER,
    '# ' + title,
    [
      '> Syllabus reference (not assigned in StudyFlow): ' + (destination || 'None selected') + '.',
      '> ' + countLine,
      ...(seed.syntheticCoverage ? [`> Synthetic test coverage: ${seed.syntheticCoverage.used} of ${seed.syntheticCoverage.approved} approved pieces verified. No live model was used.`] : []),
      ...(seed.outlineCoverage ? [
        `> Outline coverage: ${seed.outlineCoverage.usedPieces} of ${seed.outlineCoverage.approvedPieces} approved pieces used across ${seed.includedPages} of ${seed.outlineCoverage.knownSelectedPages} known selected viewer pages` +
          (seed.outlineCoverage.unknownSelectedFiles ? `; selected viewer totals unknown for ${seed.outlineCoverage.unknownSelectedFiles} PDF ${seed.outlineCoverage.unknownSelectedFiles===1 ? 'slot' : 'slots'}` : '') + '.',
      ] : []),
      '> Source: ' + (bodyEdited ? 'edited from a PDF ' + origin + '; not a faithful transcript.' : 'reviewed PDF ' + origin + '.') +
        (seed.partial ? ' Partial source.' : '') + ' This note does not verify full PDF coverage.',
    ].join('\n'),
    normalizedBody,
  ].join('\n\n');
  return Object.freeze({status: 'ready', text, hasDestination: Boolean(destination), bodyEdited});
}
