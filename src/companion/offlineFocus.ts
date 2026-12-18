import type { FocusTimerState } from '../context/AppContext';
import type { FocusHistoryItem } from '../types/studyflow';
import type { CompanionFocusState } from '../mobile/types';

export type OfflineReceipt = 'imported' | 'adopted' | 'pc-wins';
export type OfflineReceipts = Record<string, OfflineReceipt>;
export interface OfflineFocusRecord {
  id: string;
  subjectId: string;
  subjectName: string;
  title: string;
  calendarSessionId?: string;
  startedAt: number;
  endedAt: number;
  elapsedSeconds: number;
  totalSeconds: number;
  remainingSeconds: number;
  state: 'running' | 'paused' | 'completed';
}

export function validOfflineRecord(value: unknown): value is OfflineFocusRecord {
  if (!value || typeof value !== 'object') return false;
  const r = value as OfflineFocusRecord;
  return typeof r.id === 'string' && /^phone-[a-f0-9-]{36}$/.test(r.id)
    && typeof r.subjectId === 'string' && r.subjectId.length <= 128
    && typeof r.subjectName === 'string' && r.subjectName.length <= 100
    && typeof r.title === 'string' && r.title.length > 0 && r.title.length <= 200
    && (r.calendarSessionId === undefined || typeof r.calendarSessionId === 'string' && r.calendarSessionId.length <= 128)
    && ['running', 'paused', 'completed'].includes(r.state)
    && [r.startedAt, r.endedAt, r.elapsedSeconds, r.totalSeconds, r.remainingSeconds].every(Number.isSafeInteger)
    && r.startedAt > 0 && r.endedAt >= r.startedAt
    && r.elapsedSeconds >= 0 && r.elapsedSeconds <= 86400
    && r.totalSeconds >= 60 && r.totalSeconds <= 36000
    && r.remainingSeconds >= 0 && r.remainingSeconds <= r.totalSeconds;
}

function overlaps(a: number, b: number, c: number, d: number) { return a < d && c < b; }

/** Windows always wins for overlapping runs and the same calendar session. */
export function resolveOfflineFocus(record: OfflineFocusRecord, timer: FocusTimerState, history: FocusHistoryItem[], now: number): OfflineReceipt {
  if (history.some(h => h.id === record.id)) return 'imported';
  if (timer.mobileRunId === record.id) return record.state === 'completed' ? 'imported' : 'adopted';
  const sameSession = (id?: string | null) => Boolean(record.calendarSessionId && id === record.calendarSessionId);
  if (history.some(h => sameSession(h.calendarSessionId) ||
      (h.startedAtMs !== undefined && h.endedAtMs !== undefined &&
        overlaps(record.startedAt, record.endedAt, h.startedAtMs, h.endedAtMs)))) return 'pc-wins';
  const active = timer.running || timer.elapsedSeconds > 0 || Boolean(timer.pausedFocus) || timer.completionModalOpen;
  const activeElapsed = timer.pausedFocus ? timer.pausedFocus.elapsedSeconds : timer.elapsedSeconds;
  const activeTotal = timer.pausedFocus ? timer.pausedFocus.totalSeconds : timer.totalSeconds;
  const activeRemaining = timer.pausedFocus ? timer.pausedFocus.secondsLeft : timer.secondsLeft;
  const pcStart = timer.startedAtMs ?? now - Math.max(activeElapsed, activeTotal - activeRemaining, 1) * 1000;
  if (active && (record.state !== 'completed' || sameSession(timer.calendarSessionId)
      || overlaps(record.startedAt, record.endedAt, pcStart, now))) return 'pc-wins';
  return record.state === 'completed' ? 'imported' : 'adopted';
}

// The old unowned keys are deliberately never read, migrated, sent or cleared.
const QUEUE_KEY = 'studyflow.phone.unsyncedFocus';
const ACTIVE_KEY = 'studyflow.phone.localFocus';
declare const pairingBinding: unique symbol;
export type PairingFocusBinding = string & { readonly [pairingBinding]: true };
export const STANDALONE_FOCUS_OWNER = 'standalone';
export type OfflineFocusOwner = PairingFocusBinding | typeof STANDALONE_FOCUS_OWNER;

export function isPairingFocusBinding(value: unknown): value is PairingFocusBinding {
  return typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/.test(value);
}
export function newPairingFocusBinding(): PairingFocusBinding {
  return crypto.randomUUID() as PairingFocusBinding;
}

function ownerKey(key: string, owner: OfflineFocusOwner): string {
  if (owner === STANDALONE_FOCUS_OWNER) return key + ':v2:standalone';
  if (!isPairingFocusBinding(owner)) throw new Error('Offline focus has no valid owner.');
  return key + ':v2:pair:' + owner;
}

export interface SavedOfflineFocus { at: number; focus: CompanionFocusState }

export function readStoredLocalFocus(owner: OfflineFocusOwner): SavedOfflineFocus | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(ownerKey(ACTIVE_KEY, owner)) || 'null');
    if (Number.isSafeInteger(saved?.at) && saved.at > 0 &&
        saved.focus?.origin === 'phone' && saved.focus.pendingSyncWhenOnline) return saved;
  } catch { /* Invalid local state is ignored without associating it with another owner. */ }
}
export function writeStoredLocalFocus(owner: OfflineFocusOwner, saved: SavedOfflineFocus | undefined) {
  const key = ownerKey(ACTIVE_KEY, owner);
  if (saved) localStorage.setItem(key, JSON.stringify(saved));
  else localStorage.removeItem(key);
}

// Mutations must never overwrite unreadable pending work with an empty queue.
function storedQueue(key: string): OfflineFocusRecord[] {
  const raw = localStorage.getItem(key);
  const records = raw === null ? [] : JSON.parse(raw);
  if (!Array.isArray(records) || !records.every(validOfflineRecord)) throw new Error('Unreadable Focus queue');
  return records;
}

// Finishing writes the queue before clearing the active timer. Recover even
// when the process was killed between those two writes.
export function restoreOfflineFocus(owner: OfflineFocusOwner) {
  const saved = readStoredLocalFocus(owner);
  if (saved && readOfflineQueue(owner).some(r =>
      r.id === saved.focus.localRunId && r.state === 'completed')) return;
  return saved;
}

export function nextOfflineUpload(owner: PairingFocusBinding, receipts?: OfflineReceipts) {
  if (!isPairingFocusBinding(owner)) return;
  const queue = storedQueue(ownerKey(QUEUE_KEY, owner));
  const active = readActiveOfflineRecord(owner);
  if (active && !ownOfflineReceipt(receipts, active.id) && !queue.some(r => r.id === active.id)) return active;
  return queue.find(r => {
    const receipt = ownOfflineReceipt(receipts, r.id);
    return receipt !== 'imported' && receipt !== 'pc-wins';
  });
}

export function readOfflineQueue(owner: OfflineFocusOwner): OfflineFocusRecord[] {
  try {
    const q = JSON.parse(localStorage.getItem(ownerKey(QUEUE_KEY, owner)) || '[]');
    return Array.isArray(q) ? q.filter(validOfflineRecord) : [];
  } catch { return []; }
}
export function queueOfflineRecord(owner: OfflineFocusOwner, record: OfflineFocusRecord) {
  if (!validOfflineRecord(record) || record.state !== 'completed' || record.elapsedSeconds < 1)
    throw new Error('Invalid Focus completion');
  const key = ownerKey(QUEUE_KEY, owner);
  const q = storedQueue(key);
  // A second render must not replace the first durable ending with a later timestamp.
  if (q.some(item => item.id === record.id)) return;
  localStorage.setItem(key, JSON.stringify([...q, record]));
}
export function ownOfflineReceipt(receipts: OfflineReceipts | undefined, recordId: string): OfflineReceipt | undefined {
  const value = receipts && Object.hasOwn(receipts, recordId) ? receipts[recordId] : undefined;
  return value === 'imported' || value === 'pc-wins' || value === 'adopted' ? value : undefined;
}
const REVIEW_KEY = 'studyflow.phone.windowsPrecedence';

export function pendingFocusReviews(owner: OfflineFocusOwner) {
  if (!isPairingFocusBinding(owner)) return [];
  return storedQueue(ownerKey(REVIEW_KEY, owner));
}

// A PC precedence receipt settles control only. Keep the exact local evidence
// before retiring either copy. Replaying a receipt must not grow the archive.
function preserveCompetingRuns(owner: PairingFocusBinding, queue: OfflineFocusRecord[], receipts: OfflineReceipts) {
  const disputed = queue.filter(row => ownOfflineReceipt(receipts, row.id) === 'pc-wins');
  const active = readActiveOfflineRecord(owner);
  if (active && !queue.some(row => row.id === active.id) && ownOfflineReceipt(receipts, active.id) === 'pc-wins')
    disputed.push(active);
  if (!disputed.length) return;
  const key = ownerKey(REVIEW_KEY, owner);
  const saved = pendingFocusReviews(owner);
  let changed = false;
  for (const row of disputed) {
    const index = saved.findIndex(old => old.id === row.id);
    if (index < 0) saved.push(row);
    else if (saved[index].state !== 'completed' && (row.state === 'completed' ||
      row.elapsedSeconds > saved[index].elapsedSeconds)) saved[index] = row;
    else if (row.state === 'completed' && JSON.stringify(saved[index]) !== JSON.stringify(row))
      throw Error('Competing Focus completion needs recovery');
    else continue;
    changed = true;
  }
  if (changed) {
    const bytes = JSON.stringify(saved);
    localStorage.setItem(key, bytes);
    if (localStorage.getItem(key) !== bytes) throw Error('Focus review save failed');
  }
}

export function removeAcknowledgedOfflineRecords(owner: PairingFocusBinding, receipts: OfflineReceipts) {
  if (!isPairingFocusBinding(owner)) return;
  const q = storedQueue(ownerKey(QUEUE_KEY, owner));
  preserveCompetingRuns(owner, q, receipts);
  const remaining = q.filter(r => {
    const outcome = ownOfflineReceipt(receipts, r.id);
    return outcome !== 'imported' && outcome !== 'pc-wins';
  });
  if (remaining.length === q.length) return;
  // Retire a stale active copy first. Losing power after this step still leaves
  // the completed entry available for an idempotent retry.
  const activeKey = ownerKey(ACTIVE_KEY, owner);
  const activeId = JSON.parse(localStorage.getItem(activeKey) ?? 'null')?.focus?.localRunId;
  if (q.some(r => r.id === activeId && !remaining.includes(r))) localStorage.removeItem(activeKey);
  localStorage.setItem(ownerKey(QUEUE_KEY, owner), JSON.stringify(remaining));
}
export function phoneRecord(f: CompanionFocusState, state: OfflineFocusRecord['state'], at: number, now = Date.now()): OfflineFocusRecord | undefined {
  if (!f.localRunId || !f.startedAtMs || f.origin !== 'phone') return;
  const onMidBreak = (f.phase === 'break' || f.phase === 'break_paused') && Boolean(f.pausedFocus);
  const baseSecondsLeft = onMidBreak && f.pausedFocus ? f.pausedFocus.secondsLeft : f.secondsLeft;
  const baseElapsed = onMidBreak && f.pausedFocus ? f.pausedFocus.elapsedActiveSeconds : f.elapsedActiveSeconds;
  const baseTotal = onMidBreak && f.pausedFocus ? f.pausedFocus.totalSeconds : Math.max(60, f.totalSeconds || f.intervalMinutes * 60);
  const effectiveState: OfflineFocusRecord['state'] = onMidBreak && state === 'running' ? 'paused' : state;
  const advance = effectiveState === 'running' ? Math.max(0, Math.floor((now - at) / 1000)) : 0;
  const remaining = Math.max(0, baseSecondsLeft - advance);
  const elapsed = baseElapsed + advance;
  const record: OfflineFocusRecord = {
    id: f.localRunId, subjectId: f.subjectId.slice(0, 128),
    subjectName: (f.customSubject || '').slice(0, 100), title: f.sessionTitle.slice(0, 200),
    ...(f.sessionId !== 'local-focus' && !f.sessionId.startsWith('phone-') ? { calendarSessionId: f.sessionId.slice(0, 128) } : {}),
    startedAt: f.startedAtMs, endedAt: Math.max(f.startedAtMs, now),
    elapsedSeconds: elapsed, totalSeconds: Math.min(36000, Math.max(60, baseTotal)), remainingSeconds: Math.min(Math.min(36000, Math.max(60, baseTotal)), remaining),
    state: effectiveState,
  };
  return validOfflineRecord(record) ? record : undefined;
}
export function readActiveOfflineRecord(owner: PairingFocusBinding): OfflineFocusRecord | undefined {
  if (!isPairingFocusBinding(owner)) return;
  try {
    const saved = readStoredLocalFocus(owner);
    if (!saved) return;
    const f = saved.focus;
    if ((f.phase === 'break' || f.phase === 'break_paused') && f.pausedFocus) {
      return phoneRecord(f, 'paused', saved.at);
    }
    if (!['focus', 'paused', 'completed'].includes(f.phase)) return;
    return phoneRecord(f, f.phase === 'focus' ? 'running' : f.phase === 'completed' ? 'completed' : 'paused', saved.at);
  } catch { return; }
}

// The companion reports active seconds separately from the wall-clock span.
// Without individual pause timestamps, keep the legacy day attribution.
export function completedPhoneHistory(record: OfflineFocusRecord, subjectId: string, completedAt: string): FocusHistoryItem | undefined {
  if (record.state !== 'completed' || !validOfflineRecord(record) || record.elapsedSeconds === 0) return;
  return {
    id: record.id, subjectId, taskTitle: record.title,
    calendarSessionId: record.calendarSessionId ?? null, mode: 'Custom',
    durationMinutes: record.elapsedSeconds / 60, completedAt, qualityRating: 0,
    startedAtMs: record.startedAt, endedAtMs: record.endedAt, source: 'phone',
  };
}
