import type { NoteItem, Subject } from '../types/studyflow';
import type { SyllabusLinks } from '../utils/syllabusHierarchy';
import { isChapterArchived, normalizeSyllabus, sanitizeSyllabusLinks } from '../utils/syllabusHierarchy';
import type { ChatMessageAttachmentBadge, PipAttachment } from './documentAttachments';
import type { StudyPreferences } from './studyPreferences';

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

export interface AttachmentFingerprint {
  index: number;
  name: string;
  sizeBytes: number;
  kind: PipAttachment['kind'];
  sha256: string;
}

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

// Pure FIPS 180-4 SHA-256 constants
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

export function sha256BytesSync(input: Uint8Array): string {
  const len = input.length;
  const bitLenHi = Math.floor(len / 0x20000000);
  const bitLenLo = (len << 3) >>> 0;
  const paddedLen = ((len + 9 + 63) >> 6) << 6;
  const padded = new Uint8Array(paddedLen);
  padded.set(input);
  padded[len] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(paddedLen - 8, bitLenHi, false);
  view.setUint32(paddedLen - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);
  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i++) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
}

export function sha256Utf8Sync(text: string): string {
  return sha256BytesSync(new TextEncoder().encode(text));
}

export async function sha256Bytes(input: Uint8Array): Promise<string> {
  const subtle = globalThis.crypto?.subtle;
  if (subtle && typeof subtle.digest === 'function') {
    try {
      const copy = new Uint8Array(input.byteLength);
      copy.set(input);
      const digest = await subtle.digest('SHA-256', copy.buffer);
      return Array.from(new Uint8Array(digest))
        .map((byte) => byte.toString(16).padStart(2, '0'))
        .join('');
    } catch {
      // Fall back to pure FIPS 180-4 implementation when WebCrypto is unavailable in insecure contexts.
    }
  }
  return sha256BytesSync(input);
}

/**
 * Deterministic canonical JSON matching Rust `serde_json::Value` (BTreeMap key order)
 * and JavaScript `JSON.stringify` undefined-omission semantics.
 */
export function canonicalJson(value: unknown): string {
  if (value === null) return 'null';
  const type = typeof value;
  if (type === 'boolean') return value ? 'true' : 'false';
  if (type === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null';
  if (type === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) {
    const items = value.map((entry) => {
      if (entry === undefined || typeof entry === 'function' || typeof entry === 'symbol') {
        return 'null';
      }
      return canonicalJson(entry);
    });
    return `[${items.join(',')}]`;
  }
  if (type === 'object') {
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    const parts: string[] = [];
    for (const key of keys) {
      const entry = record[key];
      if (entry === undefined || typeof entry === 'function' || typeof entry === 'symbol') continue;
      parts.push(`${JSON.stringify(key)}:${canonicalJson(entry)}`);
    }
    return `{${parts.join(',')}}`;
  }
  return 'null';
}

export function canonicalJsonSha256(value: unknown): string {
  return sha256Utf8Sync(canonicalJson(value));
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
