import { ownerKey, type Owner, type Session } from './account/session';
import { canonicalJsonSha256 } from './domain/canonicalJson';
import type { WorkspaceSnapshot } from './domain/workspaceTypes';
import { LOCAL_RECOVERY_FOCUS, LOCAL_RECOVERY_STALE, localRecoveryHasEngagedFocus } from './localRecovery';
import { portableRecordCounts, readPortableGraph } from './portableStudyBackup';

const FORMAT = 'studyflow-portable-study-backup';
const MAX_BYTES = 5 * 1024 * 1024;
const MAX_ROWS = 5000;
const EXCLUDED = Object.freeze([
  'note bodies and metadata', 'uploaded files and PDF annotations', 'planner notes',
  'flashcards, exams and quizzes', 'focus history, rewards and notifications', 'model conversations and memory',
  'preferences and account credentials', 'live focus and leases', 'replication and integration state',
  'unmapped legacy tables and private recovery copies',
]);
const COLLECTIONS = ['subjects', 'tasks', 'sessions', 'goals'] as const;
const RECURRENCE = ['recurring_events', 'recurrence_exceptions', 'recurrence_overrides'] as const;
const RULE_FIELDS = ['id', 'title', 'weekdays', 'valid_from', 'valid_until', 'start_time', 'end_time',
  'subject_id', 'studyflowSubjectId', 'blockType', 'countsTowardStudy', 'alarms', 'location'];
const EXCEPTION_FIELDS = ['series_id', 'date'];
const OVERRIDE_FIELDS = ['series_id', 'occurrence_date', 'scheduled_date', 'start_time', 'end_time'];
const OCCURRENCE = /^legacy-series-([1-9]\d*)-(\d{4}-\d{2}-\d{2})$/u;
const DATE = /^\d{4}-\d{2}-\d{2}$/u;
const CLOCK = /^(?:[01]\d|2[0-3]):[0-5]\d$/u;
const HASH = /^[a-f0-9]{64}$/u;
const DEVICE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/u;

type Row = Record<string, unknown>;
type Graph = ReturnType<typeof readPortableGraph>;
type Recurrence = Record<(typeof RECURRENCE)[number], Row[]>;
type Data = Graph & { recurrence: Recurrence; removedOccurrences: string[] };
type Dependencies = Readonly<{ notes: number; uploadedFiles: number; noteResourceLinks: number }>;
type Changes = Readonly<{ added: number; changed: number; skipped: number; conflicting: number; localOnly: number }>;
export interface PortableV2Source {
  createdAt: number;
  device: string;
  timeZone: string;
}
interface Manifest extends Readonly<PortableV2Source> {
  readonly version: 2;
  readonly ownerHash: string;
  readonly checksum: string;
  readonly counts: Readonly<ReturnType<typeof counts>>;
  readonly excluded: readonly string[];
  readonly dependencies: Dependencies;
}
export interface PortableV2Current {
  snapshot: WorkspaceSnapshot;
  revision: number;
  session: Session;
}
export interface PortableV2Preview {
  readonly manifest: Manifest;
  readonly byteSize: number;
  readonly changes: Changes;
  readonly warnings: readonly string[];
}

interface PreviewState {
  data: Data;
  owner: string;
  current?: { revision: number; hash: string; session: Session };
}
const previews = new WeakMap<PortableV2Preview, PreviewState>();

const invalid = () => new Error('Invalid StudyFlow portable backup version 2 data.');
const object = (value: unknown): value is Row => value !== null && typeof value === 'object' && !Array.isArray(value);
const exactKeys = (row: Row, keys: readonly string[]) =>
  Object.keys(row).length === keys.length && keys.every(key => Object.hasOwn(row, key));
const nonnegative = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 0;
const positive = (value: unknown): value is number => nonnegative(value) && value > 0;
const text = (value: unknown): value is string => typeof value === 'string' && value.length <= 20000;
const date = (value: unknown): value is string => {
  if (typeof value !== 'string' || !DATE.test(value)) return false;
  const time = new Date(value + 'T00:00:00Z');
  return Number.isFinite(+time) && time.toISOString().slice(0, 10) === value;
};
const clock = (value: unknown) => typeof value === 'string' && CLOCK.test(value);
const endClock = (value: unknown) => value === '24:00' || clock(value);

function byteSize(json: string) {
  if (typeof json !== 'string' || json.length > MAX_BYTES) throw new Error('Portable backups can be up to 5 MB.');
  const size = new TextEncoder().encode(json).length;
  if (size > MAX_BYTES) throw new Error('Portable backups can be up to 5 MB.');
  return size;
}

function ownerHash(owner: Owner) {
  return canonicalJsonSha256(['studyflow-portable-owner-v2', ownerKey(owner)]);
}

function sourceFields(value: Row): PortableV2Source {
  const { createdAt, device, timeZone } = value;
  if (!positive(createdAt) || createdAt > 8.64e15 || typeof device !== 'string' || !DEVICE.test(device) ||
      typeof timeZone !== 'string' || timeZone.length > 128 || !/^[A-Za-z][A-Za-z0-9_+/-]*$/u.test(timeZone)) throw invalid();
  try { new Intl.DateTimeFormat('en', { timeZone }); }
  catch { throw new Error('Portable backup time zone is invalid.'); }
  return { createdAt, device, timeZone };
}

function allow(row: unknown, fields: readonly string[], importing: boolean) {
  if (!object(row) || (importing && Object.keys(row).some(key => !fields.includes(key)))) throw invalid();
  return Object.fromEntries(fields.filter(key => Object.hasOwn(row, key) && row[key] !== undefined).map(key => [key, row[key]]));
}

function rows(value: unknown, read: (row: unknown) => Row) {
  if (!Array.isArray(value) || value.length > MAX_ROWS) throw invalid();
  return value.map(read);
}

function readRecurrence(input: unknown, graph: Graph, importing: boolean): Recurrence {
  if (!object(input) || (importing && !exactKeys(input, RECURRENCE))) throw invalid();
  const subjects = new Set(graph.subjects.map(row => row.id));
  const rules = new Set<number>();
  const recurring_events = rows(input.recurring_events, raw => {
    const row = allow(raw, RULE_FIELDS, importing);
    const { id, title, weekdays, valid_from, valid_until, start_time, end_time, subject_id,
      studyflowSubjectId, blockType, countsTowardStudy, location } = row;
    const subject = studyflowSubjectId ?? (subject_id == null ? '' : 'legacy-subject-' + String(subject_id));
    if (!positive(id) || rules.has(id) || !text(title) || typeof weekdays !== 'string' ||
        !/^\s*[0-6](?:\s*,\s*[0-6])*\s*$/u.test(weekdays) ||
        !(date(valid_from) || valid_from === '' || valid_from === null) ||
        !(valid_until == null || valid_until === '' || (date(valid_until) && valid_until >= (valid_from || ''))) ||
        !clock(start_time) || !endClock(end_time) ||
        !(subject_id == null || positive(subject_id)) ||
        (subject !== '' && (typeof subject !== 'string' || !subjects.has(subject))) ||
        (blockType !== undefined && blockType !== 'study' && blockType !== 'class' && blockType !== 'sleep' && blockType !== 'free') ||
        (countsTowardStudy !== undefined && typeof countsTowardStudy !== 'boolean') ||
        (location !== undefined && !text(location))) throw invalid();
    const days = weekdays.split(',').map(Number);
    if (new Set(days).size !== days.length) throw invalid();
    rules.add(id);
    if (row.alarms !== undefined) {
      const alarms = allow(row.alarms, ['advanceNoticeMin', 'ringAtStart', 'remindAtBedtime', 'wakeAtEnd'], importing);
      if (![0, 10, 15].some(value => value === alarms.advanceNoticeMin) ||
          !['ringAtStart', 'remindAtBedtime', 'wakeAtEnd'].every(key => typeof alarms[key] === 'boolean')) throw invalid();
      row.alarms = alarms;
    }
    return row;
  });
  const exceptions = new Set<string>();
  const overrides = new Set<string>();
  const recurrence_exceptions = rows(input.recurrence_exceptions, raw => {
    const row = allow(raw, EXCEPTION_FIELDS, importing);
    const key = String(row.series_id) + ':' + String(row.date);
    if (!positive(row.series_id) || !date(row.date) || !rules.has(row.series_id) || exceptions.has(key)) throw invalid();
    exceptions.add(key);
    return row;
  });
  const recurrence_overrides = rows(input.recurrence_overrides, raw => {
    const row = allow(raw, OVERRIDE_FIELDS, importing);
    const key = String(row.series_id) + ':' + String(row.occurrence_date);
    if (!positive(row.series_id) || !date(row.occurrence_date) || !rules.has(row.series_id) ||
        !date(row.scheduled_date) || !clock(row.start_time) || !endClock(row.end_time) || overrides.has(key)) throw invalid();
    overrides.add(key);
    return row;
  });
  return { recurring_events, recurrence_exceptions, recurrence_overrides };
}

function readData(input: unknown, importing: boolean): Data {
  if (!object(input) || (importing && !exactKeys(input, [...COLLECTIONS, 'recurrence', 'removedOccurrences']))) throw invalid();
  let graph: Graph;
  try { graph = readPortableGraph(Object.fromEntries(COLLECTIONS.map(key => [key, input[key]])), importing, 2); }
  catch { throw invalid(); }
  const source = importing ? input.recurrence : input.legacyArchive ?? Object.fromEntries(RECURRENCE.map(key => [key, []]));
  const recurrence = readRecurrence(source, graph, importing);
  const removed: unknown = importing ? input.removedOccurrences : input.removedOccurrences ?? [];
  const rules = new Set(recurrence.recurring_events.map(rule => String(rule.id)));
  function knownOccurrence(value: unknown) {
    const parts = typeof value === 'string' ? OCCURRENCE.exec(value) : null;
    // Series edits retain historical occurrence IDs and tombstones.
    return Boolean(parts && date(parts[2]) && rules.has(parts[1]));
  }
  if (!Array.isArray(removed) || removed.length > MAX_ROWS || !removed.every(knownOccurrence) ||
      new Set(removed).size !== removed.length) throw invalid();
  const removedSet = new Set(removed);
  if (!graph.sessions.every(session => session.id.startsWith('legacy-series-')
    ? knownOccurrence(session.id) && !removedSet.has(session.id)
    : !session.recurring)) throw invalid();
  return { ...graph, recurrence, removedOccurrences: removed as string[] };
}

function counts(data: Data) {
  return {
    ...portableRecordCounts(data),
    topics: data.subjects.reduce((n, subject) => n + subject.chapters.reduce((total, chapter) => total + chapter.topics.length, 0), 0),
    recurringSeries: data.recurrence.recurring_events.length,
    recurrenceExceptions: data.recurrence.recurrence_exceptions.length,
    recurrenceOverrides: data.recurrence.recurrence_overrides.length,
    removedOccurrences: data.removedOccurrences.length,
  };
}

function dependencies(snapshot: WorkspaceSnapshot): Dependencies {
  return {
    notes: snapshot.notes.length,
    uploadedFiles: snapshot.notes.reduce((n, note) => n + Math.max(note.attachments.length, Number(Boolean(note.pdf))), 0),
    noteResourceLinks: snapshot.notes.reduce((n, note) => n + note.linkedResources.length, 0),
  };
}

export function createV2(snapshot: WorkspaceSnapshot, owner: Owner, source: PortableV2Source): string {
  const data = readData(snapshot, false);
  const manifest = {
    version: 2, ...sourceFields({ ...source }), ownerHash: ownerHash(owner), counts: counts(data),
    excluded: EXCLUDED, dependencies: dependencies(snapshot),
  };
  const payload = { format: FORMAT, manifest, data };
  const json = JSON.stringify({ ...payload, manifest: { ...manifest, checksum: canonicalJsonSha256(payload) } });
  byteSize(json);
  return json;
}

function excludedCount(snapshot: WorkspaceSnapshot) {
  return snapshot.notes.length + snapshot.flashcards.length + snapshot.exams.length + snapshot.quizzes.length +
    snapshot.focusHistory.length + snapshot.challenges.length + snapshot.notifications.length +
    snapshot.folders.filter(row => row.id !== 'notes' || row.subjectId || row.unitId).length +
    snapshot.decks.filter(row => row.id !== 'review' || row.subjectId).length +
    Object.keys(snapshot.cardReviews ?? {}).length + Object.keys(snapshot.rewardLedger ?? {}).length;
}

function indexed(data: Data) {
  const items = new Map<string, unknown>();
  for (const key of COLLECTIONS) for (const row of data[key]) items.set(key + ':' + row.id, row);
  for (const row of data.recurrence.recurring_events) items.set('series:' + row.id, row);
  for (const row of data.recurrence.recurrence_exceptions) items.set('exception:' + row.series_id + ':' + row.date, row);
  for (const row of data.recurrence.recurrence_overrides) items.set('override:' + row.series_id + ':' + row.occurrence_date, row);
  for (const id of data.removedOccurrences) items.set('removed:' + id, id);
  return items;
}

function compare(data: Data, current?: WorkspaceSnapshot): Changes {
  const incoming = indexed(data);
  if (!current) return { added: incoming.size, changed: 0, skipped: 0, conflicting: 0, localOnly: 0 };
  const existing = indexed(readData(current, false));
  let added = 0;
  let changed = 0;
  let skipped = 0;
  for (const [key, row] of incoming) {
    if (!existing.has(key)) added++;
    else if (canonicalJsonSha256(row) === canonicalJsonSha256(existing.get(key))) skipped++;
    else changed++;
  }
  // Without a shared baseline, different values under the same stable ID are conflicts.
  return { added, changed, skipped, conflicting: changed,
    localOnly: [...existing.keys()].filter(key => !incoming.has(key)).length + excludedCount(current) };
}

export function previewV2(json: string, owner: Owner, current?: PortableV2Current): PortableV2Preview {
  const bytes = byteSize(json);
  let raw: unknown;
  try { raw = JSON.parse(json); } catch { throw invalid(); }
  if (!object(raw) || !exactKeys(raw, ['format', 'manifest', 'data']) || raw.format !== FORMAT || !object(raw.manifest)) throw invalid();
  const manifest = raw.manifest;
  if (manifest.version !== 2) throw new Error('Unsupported StudyFlow portable backup version.');
  const binding = ownerHash(owner);
  if (manifest.ownerHash !== binding) throw new Error('Portable backup belongs to a different workspace owner.');
  if (!exactKeys(manifest, ['version', 'ownerHash', 'checksum', 'createdAt', 'device', 'timeZone', 'counts', 'excluded', 'dependencies'])) throw invalid();
  const source = sourceFields(manifest);
  const data = readData(raw.data, true);
  const expected = counts(data);
  const { checksum, dependencies: missing } = manifest;
  if (!object(manifest.counts) || !exactKeys(manifest.counts, Object.keys(expected)) ||
      Object.entries(expected).some(([key, value]) => !object(manifest.counts) || manifest.counts[key] !== value) ||
      !Array.isArray(manifest.excluded) || manifest.excluded.length !== EXCLUDED.length ||
      EXCLUDED.some((value, index) => (manifest.excluded as unknown[])[index] !== value) ||
      !object(missing) || !exactKeys(missing, ['notes', 'uploadedFiles', 'noteResourceLinks']) ||
      !nonnegative(missing.notes) || !nonnegative(missing.uploadedFiles) || !nonnegative(missing.noteResourceLinks) ||
      typeof checksum !== 'string' || !HASH.test(checksum)) throw invalid();
  const { checksum: _checksum, ...checked } = manifest;
  if (canonicalJsonSha256({ format: FORMAT, manifest: checked, data: raw.data }) !== checksum) {
    throw new Error('Portable backup checksum did not match.');
  }
  if (current && (!nonnegative(current.revision) || current.session.signal.aborted ||
      ownerKey(current.session) !== ownerKey(owner))) throw new Error(LOCAL_RECOVERY_STALE);
  const warnings: string[] = [];
  if (missing.notes) warnings.push('Local notes and their contents are unavailable in this backup.');
  if (missing.uploadedFiles || missing.noteResourceLinks) warnings.push('Uploaded files and linked note resources are unavailable in this backup.');
  const preview: PortableV2Preview = Object.freeze({
    manifest: Object.freeze({
      ...source, version: 2, ownerHash: binding, checksum, counts: Object.freeze(expected), excluded: EXCLUDED,
      dependencies: Object.freeze({ notes: missing.notes, uploadedFiles: missing.uploadedFiles, noteResourceLinks: missing.noteResourceLinks }),
    }),
    byteSize: bytes, changes: Object.freeze(compare(data, current?.snapshot)), warnings: Object.freeze(warnings),
  });
  previews.set(preview, {
    data, owner: binding, current: current && {
      revision: current.revision, hash: canonicalJsonSha256(current.snapshot), session: current.session,
    },
  });
  return preview;
}

type RestoreMode = 'separate' | 'replace';
type Destination = { snapshot: WorkspaceSnapshot; timeZone: string };
export interface PortableV2PublishCondition {
  owner: Owner;
  session: Session;
  revision: number;
  snapshotHash: string;
  mode: RestoreMode;
  /** Required for replacement and written atomically with the new active workspace. */
  checkpoint?: WorkspaceSnapshot;
}
export interface PortableV2Stage {
  close(): Promise<void>;
  reopen(): Promise<Destination>;
  /** Atomically check the current session, owner, revision and hash and publish this verified stage.
   * A replacement must check Focus under this same lock and retain the private checkpoint.
   * A failure must leave the active workspace and its checkpoint unchanged.
   */
  publish(condition: PortableV2PublishCondition): Promise<{ workspaceId: string; undoId?: string }>;
  discard(): Promise<void>;
}
export interface PortableV2RestoreStore {
  /** Read from the active owner-scoped store. Reject expired or switched sessions. */
  current(owner: Owner): Promise<PortableV2Current>;
  /** Return a new workspace with clean local defaults. */
  fresh(): WorkspaceSnapshot;
  stage(destination: Destination): Promise<PortableV2Stage>;
}

function replacementAllowed(snapshot: WorkspaceSnapshot) {
  if (localRecoveryHasEngagedFocus(snapshot)) throw new Error(LOCAL_RECOVERY_FOCUS);
  if (excludedCount(snapshot) || snapshot.xpPoints || snapshot.nativeCalendarSync ||
      snapshot.preferences.googleCalendarSync || snapshot.preferences.googleCalendarSyncByAccount ||
      snapshot.sessions.some(row => row.notes) ||
      Object.entries(snapshot.legacyArchive ?? {}).some(([key, rows]) => !RECURRENCE.some(table => table === key) && rows.length) ||
      snapshot.legacyArchive?.recurring_events.some(row => row.notes)) {
    throw new Error('This workspace has local records or active integration state. Restore into a separate workspace.');
  }
}

function restored(data: Data, base: WorkspaceSnapshot): WorkspaceSnapshot {
  const { subjects, tasks, sessions, goals, recurrence, removedOccurrences } = structuredClone(data);
  const next = { ...base, subjects, tasks, sessions, goals, removedOccurrences,
    legacyArchive: Object.values(recurrence).some(rows => rows.length) ? { ...recurrence, tasks: [] } : undefined };
  const clock = next.focusClock;
  if (clock) next.focusClock = { ...clock, timer: { ...clock.timer, subjectId: '', taskTitle: '', calendarSessionId: null } };
  return next;
}

export async function restoreV2(
  preview: PortableV2Preview,
  owner: Owner,
  store: PortableV2RestoreStore,
  mode: RestoreMode = 'separate',
) {
  const prepared = previews.get(preview);
  if (!prepared?.current || (mode !== 'separate' && mode !== 'replace')) throw new Error(LOCAL_RECOVERY_STALE);
  if (ownerHash(owner) !== prepared.owner) throw new Error('Portable backup belongs to a different workspace owner.');
  previews.delete(preview);
  const binding = { project: owner.project, uid: owner.uid, workspace: owner.workspace };
  const { revision, hash, session } = prepared.current;
  async function checkCurrent() {
    const current = await store.current(binding);
    if (session.signal.aborted || current.session !== session) throw new Error(LOCAL_RECOVERY_STALE);
    if (mode === 'replace') replacementAllowed(current.snapshot);
    if (current.revision !== revision || canonicalJsonSha256(current.snapshot) !== hash) throw new Error(LOCAL_RECOVERY_STALE);
    return current.snapshot;
  }
  const current = await checkCurrent();
  if (mode === 'replace' && !indexed(prepared.data).size) throw new Error('An empty backup cannot replace the active workspace.');
  const checkpoint = mode === 'replace' ? structuredClone(current) : undefined;
  const snapshot = restored(prepared.data, mode === 'replace' ? current : store.fresh());
  const timeZone = preview.manifest.timeZone;
  const expectedHash = canonicalJsonSha256(snapshot);
  const stage = await store.stage({ snapshot, timeZone });
  try {
    await stage.close();
    const reopened = await stage.reopen();
    if (reopened.timeZone !== timeZone || canonicalJsonSha256(reopened.snapshot) !== expectedHash) {
      throw new Error('Portable restore did not match after reopening the staged workspace.');
    }
    await checkCurrent();
    return await stage.publish({ owner: binding, session, mode, revision, snapshotHash: hash, checkpoint });
  } catch (error) {
    try { await stage.discard(); }
    catch { throw new AggregateError([error], 'Portable restore was rejected and its staging copy requires cleanup.'); }
    throw error;
  }
}
