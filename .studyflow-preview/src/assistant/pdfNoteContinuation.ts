import type { NoteItem, Subject } from '../types/studyflow';
import type { SyllabusLinks } from '../utils/syllabusHierarchy';
import { isChapterArchived, normalizeSyllabus, sanitizeSyllabusLinks } from '../utils/syllabusHierarchy';
import type { AttachmentFingerprint, ChatMessageAttachmentBadge, PipAttachment } from './attachmentTypes';
import type { StudyPreferences } from './studyPreferences';
import {
  canonicalJson,
  canonicalJsonSha256,
  sha256Bytes,
  sha256BytesSync,
  sha256Utf8Sync,
} from '../domain/canonicalJson';

export { canonicalJson, canonicalJsonSha256, sha256Bytes, sha256BytesSync, sha256Utf8Sync };
export type { AttachmentFingerprint };

export const PDF_NOTE_SCHEMA_VERSION = 1 as const;
export const PDF_NOTE_CONTINUATION_MAX = 4;
export const PDF_NOTE_CONTINUATION_TTL_MS = 24 * 60 * 60 * 1000;
export const PDF_NOTE_JOURNAL_MAX = 8;
export const PDF_NOTE_JOURNAL_TTL_MS = 7 * 24 * 60 * 60 * 1000;
export const PDF_NOTE_JOURNAL_CONTENT_MAX = 60_000;
export const PDF_NOTE_INSTRUCTION_MAX_BYTES = 16_000;

export function fitsPdfNoteInstructionBudget(value: string): boolean {
  return value.length <= PDF_NOTE_INSTRUCTION_MAX_BYTES &&
    new TextEncoder().encode(value).byteLength <= PDF_NOTE_INSTRUCTION_MAX_BYTES;
}
export const PDF_NOTE_TOMBSTONE_MAX = 64;
export const PDF_NOTE_TOMBSTONE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export const A04_DESKTOP_REQUIRED_NOTICE =
  'Durable PDF-to-Notes saving requires the desktop StudyFlow SQLite workspace. No changes were saved.';
export const A04_REATTACH_EXACT_PDF_NOTICE =
  'Reattach the exact original PDF file(s) in the same order to continue this note request.';
export const A04_CONTINUATION_EXPIRED_NOTICE =
  'This PDF note request cannot be continued. Start a new chat with the original PDF and note instructions.';
export const A04_DESTINATION_INVALID_NOTICE =
  'The selected subject, unit, or chapter is no longer available. Choose an active destination and attach your PDF again.';
export const A04_CLARIFICATION_UNRESOLVED_NOTICE =
  'I still need an active subject, unit, or chapter to save this PDF note—or say "cancel" to stop.';
export const A04_INSTRUCTIONS_TOO_LONG_NOTICE =
  'Shorten the PDF note instructions before continuing. StudyFlow cannot save the full request at this length.';
export const A04_JOURNAL_FAILED_NOTICE =
  'StudyFlow could not record recovery metadata before saving. No note was created; please try again.';
export const A04_AUTHORIZATION_LOST_NOTICE =
  'The PDF note was not saved because its context changed. Restore Notes and syllabus context, then use Retry saving.';
export const A04_ORDINARY_SAVE_PENDING_NOTICE =
  'Other workspace changes could not be saved yet. Retry saving workspace changes first, then retry saving this note.';
export const A04_CONFLICT_REOPEN_NOTICE =
  'This workspace changed in another window. Reopen StudyFlow to reload before retrying this note save.';
export const A04_NOTE_DELETED_NOTICE =
  'This note was saved earlier and later removed from Notes.';
export const A04_NOTE_REPLACED_NOTICE =
  'This note was already saved and later modified.';



export interface PdfNoteContinuation {
  version: typeof PDF_NOTE_SCHEMA_VERSION;
  id: string;
  accountScope: string;
  workspaceScope: string;
  chatId: string;
  originTurnId: string;
  questionMessageId: string;
  originalPrompt: string;
  originalRoutingText: string;
  question: string;
  subjectId?: string;
  subjectName?: string;
  unitId?: string;
  chapterId?: string;
  attachments: AttachmentFingerprint[];
  createdAt: number;
  expiresAt: number;
}

export interface PdfNoteTurnProvenance {
  version: typeof PDF_NOTE_SCHEMA_VERSION;
  operationId: string;
  accountScope: string;
  workspaceScope: string;
  chatId: string;
  originalPrompt: string;
  originalRoutingText: string;
  subjectId: string;
  subjectName?: string;
  unitId?: string;
  chapterId?: string;
  attachments: AttachmentFingerprint[];
}

export interface PdfNoteRecoveryJournal {
  version: typeof PDF_NOTE_SCHEMA_VERSION;
  operationId: string;
  noteId: string;
  noteHash: string;
  accountScope: string;
  workspaceScope: string;
  chatId: string;
  userTurnId: string;
  messageId: string;
  status: 'pending_commit';
  subjectId: string;
  subjectName?: string;
  unitId?: string;
  chapterId?: string;
  syllabusLinks?: SyllabusLinks;
  title: string;
  content: string;
  tags?: string[];
  summary: string;
  originalPrompt: string;
  originalRoutingText: string;
  attachments: AttachmentFingerprint[];
  createdAt: number;
  expiresAt: number;
}

export type PdfNoteTombstoneKind =
  | 'continuation_cancelled'
  | 'journal_cancelled'
  | 'chat_removed'
  | 'note_deleted'
  | 'note_replaced'
  | 'destination_invalidated'
  | 'finalized';

export interface PdfNoteTombstone {
  id: string;
  kind: PdfNoteTombstoneKind;
  accountScope: string;
  workspaceScope: string;
  chatId: string;
  at: number;
}

export interface PdfNoteDurableState {
  pdfNoteContinuations?: PdfNoteContinuation[];
  pdfNoteJournals?: PdfNoteRecoveryJournal[];
  pdfNoteTombstones?: PdfNoteTombstone[];
}



const HEX_64_RE = /^[a-f0-9]{64}$/;

export function isValidAttachmentFingerprint(value: unknown): value is AttachmentFingerprint {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return (
    typeof candidate.index === 'number' &&
    Number.isInteger(candidate.index) &&
    candidate.index >= 0 &&
    typeof candidate.name === 'string' &&
    candidate.name.length > 0 &&
    typeof candidate.sizeBytes === 'number' &&
    Number.isInteger(candidate.sizeBytes) &&
    candidate.sizeBytes > 0 &&
    typeof candidate.kind === 'string' &&
    candidate.kind.length > 0 &&
    typeof candidate.sha256 === 'string' &&
    HEX_64_RE.test(candidate.sha256)
  );
}

export function buildAttachmentFingerprints(
  items: readonly Pick<PipAttachment, 'name' | 'sizeBytes' | 'kind' | 'fingerprint'>[],
): AttachmentFingerprint[] | null {
  if (!items.length) return null;
  const result: AttachmentFingerprint[] = [];
  for (let i = 0; i < items.length; i++) {
    const item = items[i];
    const sha256 = item.fingerprint?.sha256;
    if (!sha256 || !HEX_64_RE.test(sha256)) return null;
    result.push({
      index: i,
      name: item.name,
      sizeBytes: item.sizeBytes,
      kind: item.kind,
      sha256,
    });
  }
  return result;
}

export function attachmentFingerprintsMatch(
  expected: readonly AttachmentFingerprint[],
  actual: readonly AttachmentFingerprint[],
): boolean {
  if (!expected.length || expected.length !== actual.length) return false;
  for (let i = 0; i < expected.length; i++) {
    const left = expected[i];
    const right = actual[i];
    if (
      left.index !== i ||
      right.index !== i ||
      left.name !== right.name ||
      left.sizeBytes !== right.sizeBytes ||
      left.kind !== right.kind ||
      left.sha256 !== right.sha256
    ) {
      return false;
    }
  }
  return true;
}

export function attachmentsMatchFingerprints(
  expected: readonly AttachmentFingerprint[],
  live: readonly PipAttachment[],
): boolean {
  const actual = buildAttachmentFingerprints(live);
  if (!actual) return false;
  return attachmentFingerprintsMatch(expected, actual);
}

export function badgesMatchLiveAttachments(
  badges: readonly ChatMessageAttachmentBadge[] | undefined,
  live: readonly PipAttachment[],
): boolean {
  if (!badges?.length || badges.length !== live.length) return false;
  const hasFingerprints = badges.some((badge) => Boolean(badge.fingerprint));
  if (hasFingerprints) {
    if (!badges.every((badge, idx) => isValidAttachmentFingerprint(badge.fingerprint) && badge.fingerprint.index === idx)) {
      return false;
    }
    const expected = badges.map((badge) => badge.fingerprint!);
    return attachmentsMatchFingerprints(expected, live);
  }
  return badges.every((badge, i) => badge.name === live[i]?.name && badge.kind === live[i]?.kind);
}

export function computeAccountScope(input: {
  firebaseUid?: string | null;
  googleAccountId?: string | null;
  googleEmail?: string | null;
}): string {
  const uid = input.firebaseUid?.trim();
  if (uid) return `firebase:${uid}`;
  const googleId = input.googleAccountId?.trim();
  if (googleId) return `google:${googleId}`;
  const email = input.googleEmail?.trim().toLowerCase();
  if (email) return `email:${email}`;
  return 'local-desktop';
}

export function normalizeSyllabusLinksForHash(links?: SyllabusLinks): {
  unitIds: string[];
  chapterIds: string[];
} {
  return {
    unitIds: [...new Set(links?.unitIds ?? [])].sort(),
    chapterIds: [...new Set(links?.chapterIds ?? [])].sort(),
  };
}

export function computePdfNoteOperationId(input: {
  accountScope: string;
  workspaceScope: string;
  chatId: string;
  userTurnId: string;
  assistantId: string;
}): string {
  return `a04-op-${canonicalJsonSha256(input).slice(0, 24)}`;
}

export function computeDeterministicPdfNoteId(operationId: string): string {
  return `note-a04-${sha256Utf8Sync(operationId).slice(0, 24)}`;
}

export function computePdfNoteContentHash(input: {
  subjectId: string;
  title: string;
  content: string;
  syllabusLinks?: SyllabusLinks;
}): string {
  return canonicalJsonSha256({
    subjectId: input.subjectId,
    title: input.title.trim(),
    content: input.content.trim(),
    syllabusLinks: normalizeSyllabusLinksForHash(input.syllabusLinks),
  });
}

export function matchesCommittedPdfNote(
  note: NoteItem | undefined,
  expected: { noteId: string; noteHash: string },
): boolean {
  if (!note || note.id !== expected.noteId) return false;
  const actualHash = computePdfNoteContentHash({
    subjectId: note.subjectId,
    title: note.title,
    content: note.content,
    syllabusLinks: note.syllabusLinks,
  });
  return actualHash === expected.noteHash;
}

export function validateLiveNoteDestination(
  subjects: readonly Subject[],
  destination: { subjectId?: string; unitId?: string; chapterId?: string },
  expectedSubjectName?: string,
):
  | { valid: true; subject: Subject; unitId?: string; chapterId?: string; syllabusLinks: SyllabusLinks }
  | { valid: false; reason: string } {
  if (!destination.subjectId) {
    return { valid: false, reason: 'missing_subject' };
  }
  const rawSubject = subjects.find((item) => item.id === destination.subjectId);
  if (!rawSubject || rawSubject.archived) {
    return { valid: false, reason: 'subject_unavailable' };
  }
  if (
    expectedSubjectName !== undefined &&
    rawSubject.name.normalize('NFC').trim() !== expectedSubjectName.normalize('NFC').trim()
  ) {
    return { valid: false, reason: 'subject_renamed' };
  }
  const subject = normalizeSyllabus(rawSubject);
  const units = subject.units ?? [];
  if (destination.unitId) {
    const unit = units.find((item) => item.id === destination.unitId);
    if (!unit || unit.archived) {
      return { valid: false, reason: 'unit_unavailable' };
    }
  }
  if (destination.chapterId) {
    const chapter = subject.chapters.find((item) => item.id === destination.chapterId);
    if (!chapter || isChapterArchived(subject, chapter)) {
      return { valid: false, reason: 'chapter_unavailable' };
    }
    if (destination.unitId && chapter.unitId && chapter.unitId !== destination.unitId) {
      return { valid: false, reason: 'chapter_moved' };
    }
    const sanitized = sanitizeSyllabusLinks(subject, { chapterIds: [chapter.id] });
    if (!sanitized?.chapterIds?.includes(chapter.id)) {
      return { valid: false, reason: 'chapter_invalid' };
    }
    return {
      valid: true,
      subject,
      unitId: chapter.unitId ?? destination.unitId,
      chapterId: chapter.id,
      syllabusLinks: sanitized,
    };
  }
  if (destination.unitId) {
    const sanitized = sanitizeSyllabusLinks(subject, { unitIds: [destination.unitId] });
    if (!sanitized?.unitIds?.includes(destination.unitId)) {
      return { valid: false, reason: 'unit_invalid' };
    }
    return {
      valid: true,
      subject,
      unitId: destination.unitId,
      syllabusLinks: sanitized,
    };
  }
  return {
    valid: true,
    subject,
    syllabusLinks: { unitIds: [] },
  };
}

export function buildIsolatedPdfNotePreferences(memory?: StudyPreferences): Record<string, string> {
  if (!memory) return {};
  const result: Record<string, string> = {};
  if (memory.general?.trim()) {
    result['General preferences'] = memory.general.trim().slice(0, 300);
  }
  if (memory.materials?.trim()) {
    result['Study materials'] = memory.materials.trim().slice(0, 300);
  }
  // Explicitly omit `lessons` and `homework` (calendar/schedule preferences) from A04 note generation.
  return result;
}

export function buildIsolatedPdfNoteContext(input: {
  subjectId: string;
  syllabusLinks: SyllabusLinks;
  memory?: StudyPreferences;
}): string {
  const preferences = buildIsolatedPdfNotePreferences(input.memory);
  return JSON.stringify({
    destination: {
      subjectId: input.subjectId,
      syllabusLinks: input.syllabusLinks,
    },
    ...(Object.keys(preferences).length ? { preferences } : {}),
  });
}

export function buildIsolatedPdfNoteClientContext(input: {
  clockLabel: string;
  responsePrefsLine: string;
  subjectName: string;
  chapterOrUnitTitle?: string;
}): string {
  const targetLabel = input.chapterOrUnitTitle
    ? `${input.subjectName} — ${input.chapterOrUnitTitle}`
    : input.subjectName;
  return [
    `Current local date and time: ${input.clockLabel}. Resolve relative dates and times using this clock.`,
    input.responsePrefsLine,
    `Validated note destination: ${targetLabel}.`,
    'Use only the attached PDF document(s) and this validated destination. Do not rely on unrelated chats or calendar history.',
    'Never claim to have changed saved memory in ordinary reply text. The app handles memory changes through a confirmation or explicit memory commands.',
  ]
    .filter(Boolean)
    .join(' ');
}

export function buildLocalPdfNoteTitle(input: {
  fileName?: string;
  subjectName?: string;
  noteTitle?: string;
  fallbackPrompt?: string;
}): string {
  const cleanNoteTitle = input.noteTitle?.replace(/\s+/g, ' ').trim();
  const cleanSubject = input.subjectName?.replace(/\s+/g, ' ').trim();
  const cleanFile = input.fileName
    ?.replace(/\.pdf$/i, '')
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  let base = cleanNoteTitle || cleanFile || input.fallbackPrompt?.replace(/\s+/g, ' ').trim() || 'PDF Study Note';
  if (cleanSubject && !base.toLocaleLowerCase().includes(cleanSubject.toLocaleLowerCase())) {
    const combined = `${cleanSubject} · ${base}`;
    base = combined.length <= 64 ? combined : base;
  }
  return base.slice(0, 64).trim() || 'PDF Study Note';
}

function sanitizeFingerprintList(raw: unknown): AttachmentFingerprint[] | null {
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const cleaned: AttachmentFingerprint[] = [];
  for (let i = 0; i < raw.length; i++) {
    const item = raw[i];
    if (!isValidAttachmentFingerprint(item)) return null;
    if (item.index !== i) return null;
    cleaned.push({
      index: i,
      name: item.name.slice(0, 180),
      sizeBytes: item.sizeBytes,
      kind: item.kind,
      sha256: item.sha256,
    });
  }
  return cleaned;
}

function sanitizeSyllabusLinksRecord(raw: unknown): SyllabusLinks | undefined {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return undefined;
  const record = raw as Record<string, unknown>;
  const unitIds = Array.isArray(record.unitIds)
    ? record.unitIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    : undefined;
  const chapterIds = Array.isArray(record.chapterIds)
    ? record.chapterIds.filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
    : undefined;
  if (!unitIds?.length && !chapterIds?.length) return undefined;
  return {
    ...(unitIds?.length ? { unitIds: [...new Set(unitIds)] } : {}),
    ...(chapterIds?.length ? { chapterIds: [...new Set(chapterIds)] } : {}),
  };
}

export function sanitizePdfNoteDurableState(
  raw: PdfNoteDurableState | undefined,
  now = Date.now(),
): Required<PdfNoteDurableState> {
  const continuations: PdfNoteContinuation[] = [];
  const rawContinuations = Array.isArray(raw?.pdfNoteContinuations) ? raw.pdfNoteContinuations : [];
  for (const entry of rawContinuations) {
    if (!entry || typeof entry !== 'object') continue;
    const c = entry as unknown as Record<string, unknown>;
    const attachments = sanitizeFingerprintList(c.attachments);
    if (
      c.version !== PDF_NOTE_SCHEMA_VERSION ||
      typeof c.id !== 'string' || !c.id ||
      typeof c.accountScope !== 'string' || !c.accountScope ||
      typeof c.workspaceScope !== 'string' || !c.workspaceScope ||
      typeof c.chatId !== 'string' || !c.chatId ||
      typeof c.originTurnId !== 'string' || !c.originTurnId ||
      typeof c.questionMessageId !== 'string' || !c.questionMessageId ||
      typeof c.originalPrompt !== 'string' ||
      typeof c.originalRoutingText !== 'string' ||
      !fitsPdfNoteInstructionBudget(c.originalPrompt) ||
      !fitsPdfNoteInstructionBudget(c.originalRoutingText) ||
      typeof c.question !== 'string' || !c.question ||
      typeof c.createdAt !== 'number' || !Number.isFinite(c.createdAt) ||
      typeof c.expiresAt !== 'number' || !Number.isFinite(c.expiresAt) ||
      Math.min(c.expiresAt, c.createdAt + PDF_NOTE_CONTINUATION_TTL_MS) <= now ||
      !attachments
    ) {
      continue;
    }
    continuations.push({
      version: PDF_NOTE_SCHEMA_VERSION,
      id: c.id,
      accountScope: c.accountScope,
      workspaceScope: c.workspaceScope,
      chatId: c.chatId,
      originTurnId: c.originTurnId,
      questionMessageId: c.questionMessageId,
      originalPrompt: c.originalPrompt,
      originalRoutingText: c.originalRoutingText,
      question: c.question.slice(0, 500),
      ...(typeof c.subjectId === 'string' && c.subjectId ? { subjectId: c.subjectId } : {}),
      ...(typeof c.subjectName === 'string' && c.subjectName ? { subjectName: c.subjectName.slice(0, 200) } : {}),
      ...(typeof c.unitId === 'string' && c.unitId ? { unitId: c.unitId } : {}),
      ...(typeof c.chapterId === 'string' && c.chapterId ? { chapterId: c.chapterId } : {}),
      attachments,
      createdAt: c.createdAt,
      expiresAt: Math.min(c.expiresAt, c.createdAt + PDF_NOTE_CONTINUATION_TTL_MS),
    });
  }

  const journals: PdfNoteRecoveryJournal[] = [];
  const rawJournals = Array.isArray(raw?.pdfNoteJournals) ? raw.pdfNoteJournals : [];
  for (const entry of rawJournals) {
    if (!entry || typeof entry !== 'object') continue;
    const j = entry as unknown as Record<string, unknown>;
    const attachments = sanitizeFingerprintList(j.attachments);
    if (
      j.version !== PDF_NOTE_SCHEMA_VERSION ||
      typeof j.operationId !== 'string' || !j.operationId ||
      typeof j.noteId !== 'string' || !j.noteId ||
      typeof j.noteHash !== 'string' || !HEX_64_RE.test(j.noteHash) ||
      typeof j.accountScope !== 'string' || !j.accountScope ||
      typeof j.workspaceScope !== 'string' || !j.workspaceScope ||
      typeof j.chatId !== 'string' || !j.chatId ||
      typeof j.userTurnId !== 'string' || !j.userTurnId ||
      typeof j.messageId !== 'string' || !j.messageId ||
      j.status !== 'pending_commit' ||
      typeof j.subjectId !== 'string' || !j.subjectId ||
      typeof j.title !== 'string' || !j.title.trim() ||
      typeof j.content !== 'string' || !j.content.trim() ||
      typeof j.summary !== 'string' || !j.summary.trim() ||
      typeof j.originalPrompt !== 'string' ||
      typeof j.originalRoutingText !== 'string' ||
      !fitsPdfNoteInstructionBudget(j.originalPrompt) ||
      !fitsPdfNoteInstructionBudget(j.originalRoutingText) ||
      typeof j.createdAt !== 'number' || !Number.isFinite(j.createdAt) ||
      typeof j.expiresAt !== 'number' || !Number.isFinite(j.expiresAt) ||
      !attachments
    ) {
      continue;
    }
    const tags = Array.isArray(j.tags)
      ? j.tags.filter((tag): tag is string => typeof tag === 'string' && tag.trim().length > 0).slice(0, 8)
      : undefined;
    journals.push({
      version: PDF_NOTE_SCHEMA_VERSION,
      operationId: j.operationId,
      noteId: j.noteId,
      noteHash: j.noteHash,
      accountScope: j.accountScope,
      workspaceScope: j.workspaceScope,
      chatId: j.chatId,
      userTurnId: j.userTurnId,
      messageId: j.messageId,
      status: 'pending_commit',
      subjectId: j.subjectId,
      ...(typeof j.subjectName === 'string' && j.subjectName ? { subjectName: j.subjectName.slice(0, 200) } : {}),
      ...(typeof j.unitId === 'string' && j.unitId ? { unitId: j.unitId } : {}),
      ...(typeof j.chapterId === 'string' && j.chapterId ? { chapterId: j.chapterId } : {}),
      ...(sanitizeSyllabusLinksRecord(j.syllabusLinks) ? { syllabusLinks: sanitizeSyllabusLinksRecord(j.syllabusLinks) } : {}),
      title: j.title.trim().slice(0, 200),
      content: j.content.trim().slice(0, PDF_NOTE_JOURNAL_CONTENT_MAX),
      ...(tags?.length ? { tags } : {}),
      summary: j.summary.trim().slice(0, 300),
      originalPrompt: j.originalPrompt,
      originalRoutingText: j.originalRoutingText,
      attachments,
      createdAt: j.createdAt,
      expiresAt: Math.min(j.expiresAt, j.createdAt + PDF_NOTE_JOURNAL_TTL_MS),
    });
  }

  const tombstones: PdfNoteTombstone[] = [];
  const rawTombstones = Array.isArray(raw?.pdfNoteTombstones) ? raw.pdfNoteTombstones : [];
  for (const entry of rawTombstones) {
    if (!entry || typeof entry !== 'object') continue;
    const t = entry as unknown as Record<string, unknown>;
    if (
      typeof t.id !== 'string' || !t.id ||
      typeof t.kind !== 'string' ||
      typeof t.accountScope !== 'string' || !t.accountScope ||
      typeof t.workspaceScope !== 'string' || !t.workspaceScope ||
      typeof t.chatId !== 'string' || !t.chatId ||
      typeof t.at !== 'number' || !Number.isFinite(t.at) ||
      now - t.at > PDF_NOTE_TOMBSTONE_TTL_MS
    ) {
      continue;
    }
    tombstones.push({
      id: t.id,
      kind: t.kind as PdfNoteTombstoneKind,
      accountScope: t.accountScope,
      workspaceScope: t.workspaceScope,
      chatId: t.chatId,
      at: t.at,
    });
  }

  const dedupeByKey = <T,>(items: T[], getKey: (item: T) => string, sortBy: (item: T) => number, limit: number): T[] => {
    const map = new Map<string, T>();
    for (const item of items) {
      const key = getKey(item);
      const existing = map.get(key);
      if (!existing || sortBy(item) >= sortBy(existing)) {
        map.set(key, item);
      }
    }
    return [...map.values()].sort((a, b) => sortBy(b) - sortBy(a)).slice(0, limit);
  };

  return {
    pdfNoteContinuations: dedupeByKey(continuations, (c) => c.id, (c) => c.createdAt, Infinity),
    pdfNoteJournals: dedupeByKey(journals, (j) => j.operationId, (j) => j.createdAt, Infinity),
    pdfNoteTombstones: dedupeByKey(tombstones, (t) => t.id, (t) => t.at, PDF_NOTE_TOMBSTONE_MAX),
  };
}

export function isTombstoned(
  tombstones: readonly PdfNoteTombstone[] | undefined,
  id: string,
): boolean {
  return Boolean(tombstones?.some((item) => item.id === id));
}

export function addTombstone(
  current: Required<PdfNoteDurableState>,
  tombstone: PdfNoteTombstone,
  now = Date.now(),
): Required<PdfNoteDurableState> {
  return sanitizePdfNoteDurableState(
    {
      pdfNoteContinuations: current.pdfNoteContinuations.filter((item) => item.id !== tombstone.id),
      pdfNoteJournals: current.pdfNoteJournals.filter((item) => item.operationId !== tombstone.id),
      pdfNoteTombstones: [...current.pdfNoteTombstones, tombstone],
    },
    now,
  );
}

export function findActiveContinuation(input: {
  continuations: readonly PdfNoteContinuation[] | undefined;
  tombstones: readonly PdfNoteTombstone[] | undefined;
  accountScope: string;
  workspaceScope: string;
  chatId: string;
  lastMessageId?: string;
  now?: number;
}): PdfNoteContinuation | null {
  const now = input.now ?? Date.now();
  if (!input.continuations?.length || !input.lastMessageId) return null;
  for (const item of input.continuations) {
    if (
      item.version === PDF_NOTE_SCHEMA_VERSION &&
      item.accountScope === input.accountScope &&
      item.workspaceScope === input.workspaceScope &&
      item.chatId === input.chatId &&
      item.questionMessageId === input.lastMessageId &&
      item.expiresAt > now &&
      !isTombstoned(input.tombstones, item.id)
    ) {
      return item;
    }
  }
  return null;
}

export function findActiveJournalByMessageId(input: {
  journals: readonly PdfNoteRecoveryJournal[] | undefined;
  tombstones: readonly PdfNoteTombstone[] | undefined;
  accountScope: string;
  workspaceScope: string;
  chatId?: string;
  messageId: string;
  now?: number;
}): PdfNoteRecoveryJournal | null {
  // A requested write that has not resolved stays recoverable until explicitly closed.
  if (!input.journals?.length) return null;
  for (const item of input.journals) {
    if (
      item.version === PDF_NOTE_SCHEMA_VERSION &&
      item.messageId === input.messageId &&
      item.accountScope === input.accountScope &&
      item.workspaceScope === input.workspaceScope &&
      (!input.chatId || item.chatId === input.chatId) &&
      !isTombstoned(input.tombstones, item.operationId)
    ) {
      return item;
    }
  }
  return null;
}

export function containsRawPdfPayload(serializedJson: string): boolean {
  return (
    serializedJson.includes('"pdfBase64"') ||
    serializedJson.includes('"rawBytes"') ||
    serializedJson.includes('JVBERi0') ||
    serializedJson.includes('%PDF-')
  );
}
