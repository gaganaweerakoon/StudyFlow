import type { ChapterItem, Subject, UnitItem } from '../types/studyflow';

/** The raw current catalogue, not a view that creates or reparents legacy syllabus entries. */
type PdfStudyNoteSyllabusUnit = UnitItem & {
  /** Optional trusted catalogue/selector metadata, never provided by the model. */
  readonly displayedNumber?: number | string;
};

export type PdfStudyNoteSyllabusSubject = Pick<Subject, 'id' | 'name' | 'code' | 'archived'> & {
  readonly units?: readonly PdfStudyNoteSyllabusUnit[];
  readonly chapters: readonly Pick<ChapterItem, 'id' | 'unitId' | 'title' | 'archived'>[];
};

export interface PdfStudyNoteDestinationScope {
  readonly workspaceId: string;
  /** A fresh local run ID when the PDFs, page selection, or other generation input changes. */
  readonly runId: string;
  /** Optional restriction from trusted UI context, never a default destination. */
  readonly subjectId?: string;
}

export interface PdfStudyNoteDestinationPath {
  readonly subjectId: string;
  readonly unitId: string;
  readonly chapterId?: string;
}

type DestinationDisplay = {
  readonly subject: string;
  readonly unit: string;
  readonly chapter?: string;
};

const explicitBinding = Symbol('explicitPdfStudyNoteDestination');
type ExplicitBinding = {
  readonly [explicitBinding]: true;
  readonly scope: PdfStudyNoteDestinationScope;
  readonly path: PdfStudyNoteDestinationPath;
};

type BlockReason = 'invalid_scope' | 'no_selection' | 'invalid_selection' | 'outside_scope' |
  'destination_unavailable' | 'unsupported_hierarchy' | 'invalid_hint' | 'no_match' |
  'ambiguous_match' | 'scope_changed' | 'selection_changed';

export type PdfStudyNoteDestinationResult =
  | { readonly status: 'ready'; readonly binding: ExplicitBinding; readonly display: DestinationDisplay }
  | { readonly status: 'suggestion'; readonly path: PdfStudyNoteDestinationPath; readonly display: DestinationDisplay; readonly requiresConfirmation: true }
  | { readonly status: 'blocked'; readonly reason: BlockReason };

export type PdfStudyNoteDestinationIntent =
  | { readonly kind: 'none' }
  /** Call only from a user selection or confirmation, never with machine output. */
  | { readonly kind: 'explicit'; readonly path: PdfStudyNoteDestinationPath }
  /** Strict structured labels; prose and machine-supplied IDs are not placement evidence. */
  | { readonly kind: 'machine_hint'; readonly hint: unknown };

function blocked(reason: BlockReason): Extract<PdfStudyNoteDestinationResult, {status: 'blocked'}> {
  return { status: 'blocked', reason };
}

const isId = (value: unknown): value is string =>
  typeof value === 'string' && value.length > 0 && value === value.trim();

const validScope = (scope: PdfStudyNoteDestinationScope) =>
  !!scope && isId(scope.workspaceId) && isId(scope.runId) && (scope.subjectId === undefined || isId(scope.subjectId));

const validPath = (path: PdfStudyNoteDestinationPath) =>
  !!path && isId(path.subjectId) && isId(path.unitId) && (path.chapterId === undefined || isId(path.chapterId));

const sameScope = (a: PdfStudyNoteDestinationScope, b: PdfStudyNoteDestinationScope) =>
  a.workspaceId === b.workspaceId && a.runId === b.runId && a.subjectId === b.subjectId;
const samePath = (a: PdfStudyNoteDestinationPath, b: PdfStudyNoteDestinationPath) =>
  a.subjectId === b.subjectId && a.unitId === b.unitId && a.chapterId === b.chapterId;

// NFC preserves combining marks; joiners are significant in Sinhala, so do not strip them.
function label(value: unknown): string | undefined {
  if (typeof value !== 'string' || value.length > 300 ||
    /[\p{Cc}\p{Cf}]/u.test(value.replace(/[\u200C\u200D]/gu, ''))) return undefined;
  return value.normalize('NFC').trim().replace(/\s+/gu, ' ').toLowerCase().normalize('NFC') || undefined;
}

function unitNumber(value: unknown): number | undefined {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0 ? value : undefined;
  if (typeof value !== 'string') return undefined;
  const text = value.trim();
  if (!/^[0-9෦-෯]{1,15}$/u.test(text)) return undefined;
  return unitNumber(Number(text.replace(/[෦-෯]/gu, digit => String(digit.codePointAt(0)! - 0x0DE6))));
}

function splitTitle(title: string): { readonly raw?: string; readonly bare?: string; readonly unitNumber?: number } {
  const raw = label(title);
  const match = raw?.match(/^([0-9෦-෯]+(?:\.[0-9෦-෯]+)*)(?:[.):]\s+|\s+[·:–—-]\s+)(.+)$/u)
    ?? raw?.match(/^([0-9෦-෯]+(?:\.[0-9෦-෯]+)+)\s+(.+)$/u);
  return match ? { raw, bare: match[2], unitNumber: unitNumber(match[1]) } : { raw, bare: raw };
}

const matchesTitle = (title: string, target: string) => {
  const {raw, bare} = splitTitle(title);
  return target === raw || target === bare;
};

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' &&
    (Object.getPrototypeOf(value) === Object.prototype || Object.getPrototypeOf(value) === null);
}

type Hint = { subject: string; unitTitle?: string; unitNumber?: number; chapter?: string };
function readHint(raw: unknown): Hint | undefined {
  if (!record(raw) || Object.keys(raw).some(key => !['subject', 'unit', 'chapter'].includes(key))) return;
  const subject = label(raw.subject);
  if (!subject) return;
  const chapter = label(raw.chapter);
  if ('chapter' in raw && !chapter) return;
  let unitTitle: string | undefined;
  let recordedUnitNumber: number | undefined;
  if ('unit' in raw) {
    const unit = raw.unit;
    if (!record(unit) || Object.keys(unit).some(key => !['title', 'number'].includes(key))) return;
    unitTitle = label(unit.title);
    recordedUnitNumber = unitNumber(unit.number);
    if (('title' in unit && !unitTitle) || ('number' in unit && recordedUnitNumber === undefined) ||
      (!unitTitle && recordedUnitNumber === undefined)) return;
  }
  if (!unitTitle && recordedUnitNumber === undefined && !chapter) return;
  return {subject, unitTitle, unitNumber: recordedUnitNumber, chapter};
}

function uniqueIds(items: readonly {id: string}[]): boolean {
  const ids = new Set<string>();
  for (const item of items) {
    if (!item || !isId(item.id) || ids.has(item.id)) return false;
    ids.add(item.id);
  }
  return true;
}

function hasValidSubjectRows(subjects: readonly PdfStudyNoteSyllabusSubject[]): boolean {
  return Array.isArray(subjects) && subjects.every(subject =>
    !!subject && isId(subject.id) && typeof subject.name === 'string' && typeof subject.code === 'string');
}

function hasValidHierarchy(subject: PdfStudyNoteSyllabusSubject): boolean {
  return Array.isArray(subject.units) && Array.isArray(subject.chapters) &&
    uniqueIds(subject.units) && uniqueIds(subject.chapters) &&
    subject.units.every(unit => typeof unit.title === 'string') &&
    subject.chapters.every(chapter => typeof chapter.title === 'string');
}

function isRealUnit(subject: PdfStudyNoteSyllabusSubject, unit: UnitItem): boolean {
  // normalizeSyllabus generates this bucket for unassigned/invalid chapters (even if cached in app state).
  return unit.id !== 'unit-default-' + subject.id;
}

function resolvePath(subjects: readonly PdfStudyNoteSyllabusSubject[], path: PdfStudyNoteDestinationPath):
    {display: DestinationDisplay} | {reason: BlockReason} {
  const subjectMatches = subjects.filter(subject => subject.id === path.subjectId);
  if (subjectMatches.length > 1) return {reason: 'unsupported_hierarchy'};
  const [subject] = subjectMatches;
  if (!subject || subject.archived) return {reason: 'destination_unavailable'};
  if (!hasValidHierarchy(subject)) return {reason: 'unsupported_hierarchy'};
  const unit = subject.units!.find(candidate => candidate.id === path.unitId);
  if (!unit || unit.archived) return {reason: 'destination_unavailable'};
  if (!isRealUnit(subject, unit)) return {reason: 'unsupported_hierarchy'};
  if (path.chapterId === undefined) return {display: {subject: subject.name, unit: unit.title}};
  const chapter = subject.chapters.find(candidate => candidate.id === path.chapterId);
  if (!chapter || chapter.archived || chapter.unitId !== unit.id) return {reason: 'destination_unavailable'};
  return {display: {subject: subject.name, unit: unit.title, chapter: chapter.title}};
}

function suggest(
  subjects: readonly PdfStudyNoteSyllabusSubject[], scope: PdfStudyNoteDestinationScope, raw: unknown,
): PdfStudyNoteDestinationResult {
  const hint = readHint(raw);
  if (!hint) return blocked('invalid_hint');
  const subjectMatches = subjects.filter(subject => label(subject.name) === hint.subject || label(subject.code) === hint.subject);
  if (subjectMatches.length > 1) return blocked('ambiguous_match');
  const [subject] = subjectMatches;
  if (!subject || subject.archived) return blocked('no_match');
  if (scope.subjectId !== undefined && subject.id !== scope.subjectId) return blocked('outside_scope');
  if (!hasValidHierarchy(subject) || subjects.filter(candidate => candidate.id === subject.id).length !== 1) {
    return blocked('unsupported_hierarchy');
  }
  // Prefer a verified displayed number when the caller has one. Otherwise use an explicit
  // number recorded on the syllabus title. Never infer a number from this array's order.
  const hasUnitHint = hint.unitTitle !== undefined || hint.unitNumber !== undefined;
  const units = subject.units!.filter(unit =>
    (hint.unitTitle === undefined || matchesTitle(unit.title, hint.unitTitle)) &&
    (hint.unitNumber === undefined || (unit.displayedNumber === undefined
      ? splitTitle(unit.title).unitNumber : unitNumber(unit.displayedNumber)) === hint.unitNumber)
  );
  if (hasUnitHint && units.length > 1) return blocked('ambiguous_match');
  if (hasUnitHint && units.length === 0) return blocked('no_match');
  if (hasUnitHint && (units[0].archived || !isRealUnit(subject, units[0]))) return blocked('no_match');

  let path: PdfStudyNoteDestinationPath;
  if (hint.chapter !== undefined) {
    const chapters = subject.chapters.filter(chapter => matchesTitle(chapter.title, hint.chapter!) &&
      (!hasUnitHint || chapter.unitId === units[0].id));
    if (chapters.length > 1) return blocked('ambiguous_match');
    const [chapter] = chapters;
    if (!chapter || chapter.archived) return blocked('no_match');
    if (!isId(chapter.unitId)) return blocked('unsupported_hierarchy');
    path = {subjectId: subject.id, unitId: chapter.unitId, chapterId: chapter.id};
  } else {
    path = {subjectId: subject.id, unitId: units[0].id};
  }
  const resolved = resolvePath(subjects, path);
  return 'display' in resolved
    ? {status: 'suggestion', path, display: resolved.display, requiresConfirmation: true}
    : blocked(resolved.reason);
}

export function resolvePdfStudyNoteDestination(
  subjects: readonly PdfStudyNoteSyllabusSubject[], scope: PdfStudyNoteDestinationScope, intent: PdfStudyNoteDestinationIntent,
): PdfStudyNoteDestinationResult {
  if (!validScope(scope)) return blocked('invalid_scope');
  if (!intent || typeof intent !== 'object') return blocked('invalid_selection');
  if (intent.kind === 'none') return blocked('no_selection');
  if (!hasValidSubjectRows(subjects)) return blocked('unsupported_hierarchy');
  if (intent.kind === 'machine_hint') return suggest(subjects, scope, intent.hint);
  if (intent.kind !== 'explicit' || !validPath(intent.path)) return blocked('invalid_selection');
  if (scope.subjectId !== undefined && intent.path.subjectId !== scope.subjectId) return blocked('outside_scope');
  // Copy only the trusted selected fields so edits to caller-owned objects cannot change the binding.
  const {subjectId, unitId, chapterId} = intent.path;
  const path = Object.freeze(chapterId === undefined ? {subjectId, unitId} : {subjectId, unitId, chapterId});
  const resolved = resolvePath(subjects, path);
  if ('reason' in resolved) return blocked(resolved.reason);
  const boundScope = Object.freeze({workspaceId: scope.workspaceId, runId: scope.runId, subjectId: scope.subjectId});
  const binding = Object.freeze(Object.defineProperty({scope: boundScope, path}, explicitBinding, {value: true})) as ExplicitBinding;
  return {status: 'ready', binding, display: resolved.display};
}

/** Call from the eventual save path with the current catalogue, scope and user selection. Does not write. */
export function revalidatePdfStudyNoteDestination(
  subjects: readonly PdfStudyNoteSyllabusSubject[], currentScope: PdfStudyNoteDestinationScope,
  currentSelection: PdfStudyNoteDestinationPath | undefined, binding: ExplicitBinding,
): Extract<PdfStudyNoteDestinationResult, {status: 'ready' | 'blocked'}> {
  if (!validScope(currentScope)) return blocked('invalid_scope');
  if (!binding || !Object.hasOwn(binding, explicitBinding) || binding[explicitBinding] !== true) return blocked('invalid_selection');
  if (!sameScope(currentScope, binding.scope)) return blocked('scope_changed');
  if (!currentSelection || !validPath(currentSelection) || !samePath(currentSelection, binding.path)) {
    return blocked('selection_changed');
  }
  if (!hasValidSubjectRows(subjects)) return blocked('unsupported_hierarchy');
  const resolved = resolvePath(subjects, binding.path);
  return 'display' in resolved ? {status: 'ready', binding, display: resolved.display} : blocked(resolved.reason);
}
