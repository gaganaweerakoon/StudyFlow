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
  readonly includedPages: number;
  readonly inspectedSelectionPages: number;
  readonly unavailablePages: number;
  readonly excludedFiles: number;
  readonly partial: boolean;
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
