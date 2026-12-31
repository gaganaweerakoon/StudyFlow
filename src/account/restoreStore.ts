import { invoke } from '@tauri-apps/api/core';
import { canonicalJsonSha256 } from '../assistant/pdfNoteContinuation';
import type { WorkspaceSnapshot } from '../context/AppContext';
import { INITIAL_DASHBOARD_WIDGETS } from '../data/mockData';
import { LOCAL_RECOVERY_STALE } from '../localRecovery';
import type { PortableV2RestoreStore, PortableV2Stage } from '../portableStudyBackupV2';
import { ownerKey, type Session } from './session';

type NativeCall = (command: string, payload: Record<string, unknown>) => Promise<unknown>;
export interface NativePortableRestoreOptions {
  session: Session;
  handle: string;
  checkSession(session: Session): void;
  flushOrdinary(): Promise<void>;
  freshDefaults?(): unknown;
  invoke?: NativeCall;
}

const hash = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/u.test(value);
const id = (value: unknown): value is string => typeof value === 'string' && /^[A-Za-z0-9_-]{1,128}$/u.test(value);
const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);
const stale = () => new Error(LOCAL_RECOVERY_STALE);
const badReceipt = () => new Error('The native restore store returned an invalid receipt.');

export function nativePortableRestoreDefaults(): WorkspaceSnapshot {
  return {
    theme: 'light', accentColor: '#4F46E5', density: 'compact',
    dashboardWidgets: structuredClone(INITIAL_DASHBOARD_WIDGETS),
    subjects: [], tasks: [], sessions: [], goals: [],
    folders: [{ id: 'notes', name: 'Notes' }], notes: [],
    decks: [{ id: 'review', title: 'General Review', subjectId: '', description: '', lastReviewed: '', retentionRate: 0 }],
    flashcards: [], exams: [], quizzes: [], focusHistory: [], challenges: [], notifications: [], xpPoints: 0,
    preferences: {
      name: 'Student', email: '', major: '', pomodoroFocusMin: 50, pomodoroBreakMin: 10,
      ambientSound: 'None', breaksEnabled: true, autoStartBreaks: false, desktopNotifications: true,
      examReminders: true, weeklyDigest: true, reducedMotion: false, highContrastText: false,
      showFocusStreak: true, localBackupAuto: false,
    },
  };
}

interface SourceProof {
  revision: number;
  nativeHash: string;
  semanticHash: string;
}

export function createNativePortableRestoreStore(options: NativePortableRestoreOptions): PortableV2RestoreStore {
  const { session, handle, checkSession, flushOrdinary, invoke: call = invoke } = options;
  const owner = ownerKey(session);
  if (typeof handle !== 'string' || !handle.trim() || handle.length > 512) throw stale();
  let source: SourceProof | undefined;

  function check() {
    if (session.signal.aborted) throw stale();
    checkSession(session);
  }

  function command(name: string, payload: Record<string, unknown> = {}) {
    return call(name, { ...payload, handle });
  }

  function fresh() {
    check();
    const defaults = nativePortableRestoreDefaults();
    if (options.freshDefaults) {
      const proposed = structuredClone(options.freshDefaults());
      if (!object(proposed) || canonicalJsonSha256(proposed) !== canonicalJsonSha256(defaults)) {
        throw new Error('The restore workspace defaults contain unexpected settings or data.');
      }
    }
    return defaults;
  }

  return {
    fresh,
    async current(expected) {
      check();
      if (ownerKey(expected) !== owner) throw stale();
      await flushOrdinary();
      check();
      const receipt = await command('workspace_current');
      check();
      if (!object(receipt) || typeof receipt.revision !== 'number' || !Number.isSafeInteger(receipt.revision) ||
          receipt.revision < 0 || !object(receipt.snapshot) || !hash(receipt.snapshotHash)) throw badReceipt();
      const snapshot = receipt.revision === 0 && Object.keys(receipt.snapshot).length === 0
        ? fresh() : structuredClone(receipt.snapshot) as unknown as WorkspaceSnapshot;
      source = { revision: receipt.revision, nativeHash: receipt.snapshotHash, semanticHash: canonicalJsonSha256(snapshot) };
      return { session, snapshot, revision: receipt.revision };
    },
    async stage(destination) {
      check();
      const baseline = source;
      if (!baseline) throw stale();
      const { snapshot, timeZone } = structuredClone(destination);
      const defaults = fresh();
      const localState = { ...snapshot, subjects: defaults.subjects, tasks: defaults.tasks, sessions: defaults.sessions,
        goals: defaults.goals, legacyArchive: undefined, removedOccurrences: undefined };
      if (canonicalJsonSha256(localState) !== canonicalJsonSha256(defaults)) {
        throw new Error('Only a fresh, separate workspace can be staged for this restore.');
      }
      const expectedHash = canonicalJsonSha256(snapshot);
      const stageId = await command('restore_stage', { snapshot, timeZone });
      if (!id(stageId)) throw badReceipt();
      try { check(); }
      catch (error) {
        try { await command('restore_discard', { stageId }); }
        catch { throw new AggregateError([error], 'The restore session expired and its staging copy requires cleanup.'); }
        throw error;
      }

      let state: 'open' | 'closed' | 'reopening' | 'verified' | 'publishing' | 'published' | 'discarded' = 'open';
      const stage: PortableV2Stage = {
        async close() {
          check();
          if (state !== 'open') throw stale();
          // Native staging has already closed its database handle before returning.
          state = 'closed';
        },
        async reopen() {
          check();
          if (state !== 'closed') throw stale();
          state = 'reopening';
          const receipt = await command('restore_reopen', { stageId });
          check();
          if (state !== 'reopening' || !object(receipt) || receipt.timeZone !== timeZone ||
              !object(receipt.snapshot) || canonicalJsonSha256(receipt.snapshot) !== expectedHash) {
            throw new Error('The native staged workspace did not match after reopening.');
          }
          state = 'verified';
          return { snapshot: structuredClone(receipt.snapshot) as unknown as WorkspaceSnapshot, timeZone };
        },
        async publish(condition) {
          check();
          if (condition.mode !== 'separate' || condition.checkpoint !== undefined) {
            throw new Error('The native restore store only publishes separate workspaces.');
          }
          if (state !== 'verified' || condition.session !== session || ownerKey(condition.owner) !== owner ||
              condition.revision !== baseline.revision || condition.snapshotHash !== baseline.semanticHash ||
              source?.revision !== baseline.revision || source.semanticHash !== baseline.semanticHash ||
              source.nativeHash !== baseline.nativeHash) throw stale();
          state = 'publishing';
          const receipt = await command('restore_publish', {
            stageId, revision: baseline.revision, snapshotHash: baseline.nativeHash,
          });
          if (!object(receipt) || !id(receipt.workspaceId)) throw badReceipt();
          state = 'published';
          check();
          return { workspaceId: receipt.workspaceId };
        },
        async discard() {
          if (state === 'published' || state === 'discarded') return;
          state = 'discarded';
          await command('restore_discard', { stageId });
        },
      };
      return stage;
    },
  };
}
