import { canonicalJson } from '../domain/canonicalJson';
import type { WorkspaceSnapshot } from '../domain/workspaceTypes';
import { validateWorkspaceStructure } from '../domain/workspaceValidation';
import type { StudySession } from '../types/studyflow';

export { validateWorkspaceStructure };

export const MAX_DATABASE_IMPORT_BYTES = 128 * 1024 * 1024;
const SQLITE_MAGIC = 'SQLite format 3\0';

export type DatabaseImportStage =
  | 'idle'
  | 'validating'
  | 'preview'
  | 'backing_up'
  | 'staging'
  | 'committing'
  | 'verifying'
  | 'complete'
  | 'error';

export interface WorkspaceCounts {
  subjects: number;
  sessions: number;
  tasks: number;
  goals: number;
  notes: number;
  flashcards: number;
  exams: number;
  focusHistory: number;
}

export interface InspectedDatabaseImport {
  fileName: string;
  fileSizeBytes: number;
  format: 'studyflow-v2' | 'studyflow-legacy-v1';
  integrityStatus: 'ok';
  counts: WorkspaceCounts;
  mergedSleepPairs: number;
  strippedCloudFields: string[];
  workspace: WorkspaceSnapshot;
}

export interface DatabaseImportHost {
  flush: () => Promise<void>;
  getRevision: () => number;
  hasPending: () => boolean;
  isBusy: () => boolean;
  saveExact: (data: WorkspaceSnapshot) => Promise<number>;
  inspect?: () => Promise<{ revision: number; data: WorkspaceSnapshot } | null>;
  fence?: (reason: string) => void;
  isFenced?: () => boolean;
}

export interface DatabaseImportExecutionResult {
  ok: boolean;
  rollbackBackupPath: string | null;
  newRevision?: number;
  error?: string;
  rolledBack: boolean;
  requiresReload?: boolean;
  proof?: 'not_dispatched' | 'verified_unchanged' | 'unverified';
}

export function normalizeOvernightSleepSessions(rows: StudySession[]): {
  sessions: StudySession[];
  mergedPairs: number;
} {
  const pairs = new Map<string, StudySession[]>();
  const skip = new Set<StudySession>();
  const extend = new Set<StudySession>();

  for (const r of rows) {
    if (
      r.blockType !== 'sleep' ||
      r.title !== 'Sleep' ||
      r.linkedTaskId ||
      r.countsTowardStudy ||
      r.recurring
    ) {
      continue;
    }
    const list = pairs.get(r.date) ?? [];
    list.push(r);
    pairs.set(r.date, list);
  }

  for (const group of pairs.values()) {
    if (group.length !== 2) continue;
    const am = group.find((r) => r.startHour === 0 && r.durationHours === 5);
    const pm = group.find((r) => r.startHour === 23 && r.durationHours === 1);
    if (am && pm && am.status === pm.status) {
      skip.add(am);
      extend.add(pm);
    }
  }

  return {
    sessions: rows
      .filter((r) => !skip.has(r))
      .map((r) => (extend.has(r) ? { ...r, durationHours: 6 } : r)),
    mergedPairs: extend.size,
  };
}

export function countWorkspaceItems(w: Partial<WorkspaceSnapshot> | undefined): WorkspaceCounts {
  return {
    subjects: Array.isArray(w?.subjects) ? w.subjects.length : 0,
    sessions: Array.isArray(w?.sessions) ? w.sessions.length : 0,
    tasks: Array.isArray(w?.tasks) ? w.tasks.length : 0,
    goals: Array.isArray(w?.goals) ? w.goals.length : 0,
    notes: Array.isArray(w?.notes) ? w.notes.length : 0,
    flashcards: Array.isArray(w?.flashcards) ? w.flashcards.length : 0,
    exams: Array.isArray(w?.exams) ? w.exams.length : 0,
    focusHistory: Array.isArray(w?.focusHistory) ? w.focusHistory.length : 0,
  };
}

export function hasSqliteMagicHeader(bytes: Uint8Array): boolean {
  if (bytes.byteLength < SQLITE_MAGIC.length) return false;
  for (let i = 0; i < SQLITE_MAGIC.length; i++) {
    if (bytes[i] !== SQLITE_MAGIC.charCodeAt(i)) return false;
  }
  return true;
}

/** Applied only to a replacement snapshot, never to the live workspace. */
export function stripCloudIntegrations(workspace: WorkspaceSnapshot): string[] {
  const stripped: string[] = [];
  const prefs = workspace.preferences;
  if (prefs.googleAccount) stripped.push('Google account link');
  if (prefs.googleCalendarSync || prefs.googleCalendarSyncByAccount) stripped.push('Google Calendar sync history');
  if (workspace.nativeCalendarSync) stripped.push('Google Calendar sync queue');
  delete prefs.googleAccount;
  delete prefs.googleCalendarSync;
  delete prefs.googleCalendarSyncByAccount;
  delete workspace.nativeCalendarSync;
  if (prefs.pipCheckIns?.phoneDelivery) {
    prefs.pipCheckIns = { ...prefs.pipCheckIns, phoneDelivery: false };
    stripped.push('Phone companion delivery');
  }
  return stripped;
}

export async function inspectSqliteDatabaseBytes(
  bytes: Uint8Array,
  fileName: string,
  options?: {
    locateWasm?: () => string;
    stripCloudIntegrations?: boolean;
  },
): Promise<InspectedDatabaseImport> {
  if (bytes.byteLength === 0) {
    throw new Error('The selected file is empty.');
  }
  if (bytes.byteLength > MAX_DATABASE_IMPORT_BYTES) {
    throw new Error('Please choose a StudyFlow SQLite database under 128 MB.');
  }
  if (!hasSqliteMagicHeader(bytes)) {
    throw new Error('This file is not a valid SQLite 3 database (corrupt or wrong format).');
  }

  const { default: initSqlJs } = await import('sql.js');
  const sqlConfig = options?.locateWasm
    ? { locateFile: options.locateWasm }
    : typeof window !== 'undefined'
      ? {
          locateFile: () => {
            // Resolved lazily in browser/Vite
            return new URL('sql.js/dist/sql-wasm.wasm', import.meta.url).href;
          },
        }
      : undefined;

  const SQL = await initSqlJs(sqlConfig);
  let db: InstanceType<typeof SQL.Database>;
  try {
    db = new SQL.Database(bytes);
  } catch {
    throw new Error('Could not open SQLite file. The database may be corrupt or truncated.');
  }

  try {
    // Hardened read-only inspection against malicious SQLite schemas/triggers
    db.run('PRAGMA trusted_schema = OFF; PRAGMA query_only = ON;');

    const checkResult = db.exec('PRAGMA integrity_check;');
    const checkValue = String(checkResult[0]?.values?.[0]?.[0] ?? '').toLowerCase();
    if (checkValue !== 'ok') {
      throw new Error(`SQLite integrity check failed (${checkValue || 'corrupt pages'}).`);
    }

    const tablesResult = db.exec("SELECT name FROM sqlite_master WHERE type='table'");
    const tableNames = new Set(
      (tablesResult[0]?.values ?? []).map((row) => String(row[0] ?? '')),
    );

    let format: 'studyflow-v2' | 'studyflow-legacy-v1';
    let parsedWorkspace: WorkspaceSnapshot;

    if (tableNames.has('documents')) {
      const rows = db.exec("SELECT data FROM documents WHERE name = 'workspace' LIMIT 2")[0]?.values;
      if (!rows || rows.length !== 1) {
        throw new Error('No StudyFlow workspace record found in this database.');
      }
      let json: unknown;
      try {
        json = JSON.parse(String(rows[0][0]));
      } catch {
        throw new Error('Workspace JSON inside this SQLite file is corrupted.');
      }
      parsedWorkspace = validateWorkspaceStructure(json);
      format = 'studyflow-v2';
    } else if (tableNames.has('subjects') && (tableNames.has('tasks') || tableNames.has('study_sessions'))) {
      // Legacy v1 relational tables migration into StudyFlow v2 workspace snapshot
      const readRows = (table: string): Array<Record<string, unknown>> => {
        if (!tableNames.has(table)) return [];
        const res = db.exec(`SELECT * FROM "${table}"`);
        if (!res[0]) return [];
        const { columns, values } = res[0];
        return values.map((row) =>
          Object.fromEntries(columns.map((col, idx) => [col, row[idx]])),
        );
      };
      const subjects = readRows('subjects').map((row, idx) => ({
        id: String(row.id ?? `sub-legacy-${idx}`),
        code: String(row.code ?? row.name ?? 'SUB').slice(0, 12),
        name: String(row.name ?? 'Imported Subject'),
        color: String(row.color ?? '#DC143C'),
        instructor: String(row.instructor ?? ''),
        credits: Number(row.credits ?? 3) || 3,
        targetGrade: String(row.target_grade ?? 'A'),
        currentScore: Number(row.current_score ?? 0) || 0,
        weeklyGoalHours: Number(row.weekly_goal_hours ?? 4) || 4,
        chapters: [],
      }));
      const tasks = readRows('tasks').map((row, idx) => ({
        id: String(row.id ?? `tsk-legacy-${idx}`),
        subjectId: String(row.subject_id ?? subjects[0]?.id ?? ''),
        title: String(row.title ?? 'Imported Task'),
        dueDate: String(row.due_date ?? new Date().toISOString().slice(0, 10)),
        priority: (row.priority === 'High' || row.priority === 'Low' ? row.priority : 'Medium') as 'High' | 'Medium' | 'Low',
        status: (row.status === 'done' || row.status === 'in_progress' ? row.status : 'todo') as 'todo' | 'in_progress' | 'done',
        estimatedMinutes: Number(row.estimated_minutes ?? 30) || 30,
        subtasks: [],
      }));
      const sessions = readRows('study_sessions').map((row, idx) => ({
        id: String(row.id ?? `ses-legacy-${idx}`),
        subjectId: String(row.subject_id ?? subjects[0]?.id ?? ''),
        title: String(row.title ?? 'Study Session'),
        date: String(row.date ?? new Date().toISOString().slice(0, 10)),
        startHour: Math.max(0, Math.min(23.5, Number(row.start_hour ?? 9) || 9)),
        durationHours: Math.max(0.25, Math.min(24, Number(row.duration_hours ?? 1) || 1)),
        type: 'Study' as const,
        status: (row.status === 'completed' ? 'completed' : 'scheduled') as 'scheduled' | 'completed',
      }));

      const notes = readRows('notes').map((row, idx) => ({
        id: String(row.id ?? `note-legacy-${idx}`),
        folderId: String(row.folder_id ?? 'notes'),
        subjectId: String(row.subject_id ?? subjects[0]?.id ?? ''),
        title: String(row.title ?? 'Imported Note'),
        updatedAt: String(row.updated_at ?? new Date().toISOString().slice(0, 10)),
        pinned: Boolean(row.pinned),
        content: String(row.content ?? ''),
        tags: [],
        linkedResources: [],
        attachments: [],
        pdfHighlights: [],
      }));

      parsedWorkspace = validateWorkspaceStructure({
        theme: 'obsidian-slate',
        accentColor: '#DC143C',
        density: 'comfortable',
        dashboardWidgets: [],
        subjects,
        tasks,
        sessions,
        goals: [],
        folders: [{ id: 'notes', name: 'General notes' }],
        notes,
        decks: [],
        flashcards: [],
        exams: [],
        quizzes: [],
        focusHistory: [],
        challenges: [],
        xpPoints: 0,
        notifications: [],
        preferences: {
          name: 'Student',
          email: '',
          major: '',
          pomodoroFocusMin: 50,
          pomodoroBreakMin: 10,
          breaksEnabled: true,
          autoStartBreaks: false,
          ambientSound: 'None',
          desktopNotifications: true,
          examReminders: true,
          weeklyDigest: true,
          reducedMotion: false,
          highContrastText: false,
          showFocusStreak: true,
          localBackupAuto: true,
        },
      });
      format = 'studyflow-legacy-v1';
    } else {
      throw new Error(
        'Incompatible SQLite schema. Select a StudyFlow database (.sqlite) containing a StudyFlow workspace.',
      );
    }

    // Clone & normalize
    const cloned = structuredClone(parsedWorkspace);
    const strippedCloudFields = options?.stripCloudIntegrations === false
      ? []
      : stripCloudIntegrations(cloned);

    const normalizedSleep = normalizeOvernightSleepSessions(cloned.sessions);
    cloned.sessions = normalizedSleep.sessions;

    return {
      fileName,
      fileSizeBytes: bytes.byteLength,
      format,
      integrityStatus: 'ok',
      counts: countWorkspaceItems(cloned),
      mergedSleepPairs: normalizedSleep.mergedPairs,
      strippedCloudFields,
      workspace: cloned,
    };
  } finally {
    db.close();
  }
}

export async function executeSafeDatabaseImport(params: {
  inspected: InspectedDatabaseImport;
  host: DatabaseImportHost;
  createRollbackBackup: (revision: number) => Promise<string | null>;
  onStage?: (stage: DatabaseImportStage, detail?: string) => void;
}): Promise<DatabaseImportExecutionResult> {
  const { inspected, host, createRollbackBackup, onStage } = params;
  let rollbackBackupPath: string | null = null;
  let baselineRevision: number | undefined;
  let baselineCanonical: string | null = null;
  let baselineKnown = false;
  let commitDispatched = false;

  try {
    // Re-validate before replacing so direct callers cannot bypass structural checks.
    validateWorkspaceStructure(inspected.workspace);

    if (host.isFenced?.()) {
      throw new Error('This workspace is locked after an unverified write. Reload StudyFlow before retrying.');
    }

    onStage?.('backing_up', 'Flushing pending writes and creating a restorable rollback backup…');
    await host.flush();
    baselineRevision = host.getRevision();
    rollbackBackupPath = baselineRevision > 0 ? await createRollbackBackup(baselineRevision) : null;

    if (baselineRevision > 0 && !rollbackBackupPath) throw new Error('A verified safety copy is required.');

    onStage?.('staging', 'Verifying workspace lock before atomic switch…');
    if (host.getRevision() !== baselineRevision || host.hasPending() || host.isBusy()) {
      throw new Error('Your workspace changed while preparing the import. No data was modified — please retry.');
    }

    if (host.inspect) {
      const before = await host.inspect();
      if (before && before.revision === baselineRevision) {
        baselineCanonical = canonicalJson(before.data);
        baselineKnown = true;
      } else if (before === null && baselineRevision === 0) {
        baselineCanonical = null;
        baselineKnown = true;
      }
    }

    // Inspection awaits IPC. Recheck the live revision before dispatching the write.
    if (host.getRevision() !== baselineRevision || host.hasPending() || host.isBusy() || host.isFenced?.()) {
      throw new Error('Workspace changed during verification. Review the current data before retrying.');
    }
    onStage?.('committing', 'Writing migrated workspace atomically…');
    commitDispatched = true;
    const newRevision = await host.saveExact(inspected.workspace);

    onStage?.('verifying', 'Verifying committed database revision…');
    if (!Number.isFinite(newRevision) || newRevision <= baselineRevision) {
      host.fence?.('Database commit verification failed. Reload StudyFlow before making further edits.');
      throw new Error('Database commit verification failed. Reload StudyFlow before continuing. Your safety copy is preserved.');
    }

    if (host.inspect) {
      const reopened = await host.inspect();
      if (
        !reopened ||
        reopened.revision !== newRevision ||
        canonicalJson(reopened.data) !== canonicalJson(inspected.workspace)
      ) {
        host.fence?.('The replacement write finished but verification failed. Reload StudyFlow before continuing.');
        throw new Error('The write finished but verification failed. Reopen StudyFlow before continuing. Your safety copy is preserved.');
      }
    }
    onStage?.('complete', 'Workspace imported and verified.');
    return {
      ok: true,
      rollbackBackupPath,
      newRevision,
      rolledBack: false,
      requiresReload: true,
    };
  } catch (error) {
    // saveExact is an atomic compare-and-swap. Never claim unchanged data without proof,
    // and always fence the writer after a dispatched commit whose disk state is not proven unchanged.
    let rolledBack = false;
    let proof: DatabaseImportExecutionResult['proof'] = 'unverified';
    let requiresReload = true;

    if (!commitDispatched) {
      rolledBack = true;
      proof = 'not_dispatched';
      requiresReload = false;
    } else if (baselineRevision !== undefined && baselineKnown && host.inspect) {
      try {
        const after = await host.inspect();
        const matchesBaseline =
          baselineCanonical === null
            ? after === null && baselineRevision === 0
            : after !== null &&
              after.revision === baselineRevision &&
              canonicalJson(after.data) === baselineCanonical;
        if (matchesBaseline) {
          rolledBack = true;
          proof = 'verified_unchanged';
          requiresReload = false;
        }
      } catch {
        rolledBack = false;
        proof = 'unverified';
      }
    }

    if (host.isFenced?.()) requiresReload = true;
    if (!rolledBack) {
      host.fence?.('Database import could not verify disk state. Reload StudyFlow before making further edits.');
      requiresReload = true;
    }

    const message = error instanceof Error ? error.message : String(error);
    onStage?.('error', message);
    return {
      ok: false,
      rollbackBackupPath,
      error: message,
      rolledBack,
      requiresReload,
      proof,
    };
  }
}
