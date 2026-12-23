import { canonicalJson } from '../domain/canonicalJson';
import type { FocusTimerState } from '../domain/workspaceTypes';
import type { FocusHistoryItem } from '../types/studyflow';

// Consumed IDs are device-local. A restored or replayed handoff is never a
// command to switch an active clock or count the completed segment again.
export function acceptHandoff(
  history: FocusHistoryItem[],
  timer: FocusTimerState,
  preferences: object,
  id: string,
) {
  const row = history.find((r) => r.id === id);
  const claims = (preferences as { lanClaims?: string[] }).lanClaims ?? [];
  const runId = 'handoff:' + id;
  if (
    !row ||
    row.handoff?.to !== 'windows' ||
    claims.includes(id) ||
    history.some((r) => r.id === runId) ||
    timer.running ||
    timer.startedAtMs != null ||
    timer.elapsedSeconds ||
    timer.pausedFocus ||
    timer.phase === 'break' ||
    timer.completionModalOpen ||
    timer.runId?.startsWith('handoff:') ||
    timer.mobileRunId
  )
    return;
  const seconds = Math.ceil(row.handoff.remainingMs / 1000);
  if (!Number.isSafeInteger(seconds) || seconds <= 0 || seconds > 36000) return;
  const next: FocusTimerState = {
    ...timer,
    runId,
    mobileRunId: undefined,
    startedAtMs: undefined,
    phaseStartedAtMs: undefined,
    phaseBaseElapsedSeconds: undefined,
    phaseBaseSecondsLeft: undefined,
    activeSpans: undefined,
    mode: 'Custom',
    phase: 'focus',
    running: false,
    taskId: row.taskId,
    taskTitle: row.taskTitle,
    subjectId: row.subjectId,
    calendarSessionId: null,
    totalSeconds: seconds,
    secondsLeft: seconds,
    elapsedSeconds: 0,
    manualDurationOverride: true,
  };
  return { timer: next, lanClaims: [...claims, id] };
}


type TransferWriter<T> = {
  saveExact: (next: T) => Promise<number>;
  getRevision: () => number;
  inspect: () => Promise<{ revision: number; data: T } | null>;
  adoptCommittedRevision: (before: number, after: number) => boolean;
  fence?: (reason: string) => void;
};

// The caller holds the exclusive workspace lane and freezes focus commands.
// A lost native response is ambiguous. Verify the exact snapshot before
// enabling either a retry on the sender or a new start on the recipient.
export async function persistHandoff<T>(
  writer: TransferWriter<T>,
  next: T,
  adopt: () => void,
): Promise<'saved' | 'retry' | 'unverified'> {
  const before = writer.getRevision();
  try {
    let revision: number;
    try {
      revision = await writer.saveExact(next);
    } catch {
      const saved = await writer.inspect();
      if (saved?.revision === before && writer.getRevision() === before) return 'retry';
      if (!saved || saved.revision !== before + 1 || canonicalJson(saved.data) !== canonicalJson(next))
        throw Error('Uncertain transfer');
      revision = saved.revision;
      if (writer.getRevision() !== revision && !writer.adoptCommittedRevision(before, revision))
        throw Error('Transfer revision changed');
    }
    if (revision !== before + 1 || writer.getRevision() !== revision) throw Error('Invalid transfer revision');
    adopt();
    return 'saved';
  } catch {
    writer.fence?.('Reopen StudyFlow to verify the timer transfer before editing.');
    return 'unverified';
  }
}
