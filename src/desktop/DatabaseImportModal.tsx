import React, { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Database,
  FileUp,
  Loader2,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import {
  countWorkspaceItems,
  executeSafeDatabaseImport,
  inspectSqliteDatabaseBytes,
  type DatabaseImportExecutionResult,
  type DatabaseImportHost,
  type DatabaseImportStage,
  type InspectedDatabaseImport,
  type WorkspaceCounts,
} from './databaseImport';
import type { WorkspaceSnapshot } from '../context/AppContext';

interface DatabaseImportModalProps {
  currentWorkspace?: Partial<WorkspaceSnapshot>;
  host: DatabaseImportHost;
  createRollbackBackup: (revision: number) => Promise<string | null>;
  onCompleteReload?: () => void;
  buttonLabel?: string;
  readManaged?: () => Promise<InspectedDatabaseImport>;
}

const COUNT_ROWS: Array<{ key: keyof WorkspaceCounts; label: string }> = [
  { key: 'subjects', label: 'Subjects' },
  { key: 'sessions', label: 'Schedule Blocks' },
  { key: 'tasks', label: 'Tasks' },
  { key: 'goals', label: 'Goals' },
  { key: 'notes', label: 'Notes' },
  { key: 'flashcards', label: 'Flashcards' },
  { key: 'exams', label: 'Exams' },
  { key: 'focusHistory', label: 'Focus Logs' },
];

const STAGE_PROGRESS: Record<DatabaseImportStage, number> = {
  idle: 0,
  validating: 15,
  preview: 25,
  backing_up: 45,
  staging: 65,
  committing: 82,
  verifying: 94,
  complete: 100,
  error: 0,
};

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const DatabaseImportModal: React.FC<DatabaseImportModalProps> = ({
  currentWorkspace,
  host,
  createRollbackBackup,
  onCompleteReload,
  buttonLabel = 'Import SQLite Database', readManaged,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [stage, setStage] = useState<DatabaseImportStage>('idle');
  const [stageMessage, setStageMessage] = useState('');
  const [inspected, setInspected] = useState<InspectedDatabaseImport | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');
  const [result, setResult] = useState<DatabaseImportExecutionResult | null>(null);

  const currentCounts = countWorkspaceItems(currentWorkspace);
  const busy =
    stage === 'validating' ||
    stage === 'backing_up' ||
    stage === 'staging' ||
    stage === 'committing' ||
    stage === 'verifying';

  const lockedReload = stage === 'complete' || Boolean(result?.requiresReload) || (stage === 'error' && Boolean(result) && !result?.rolledBack);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy && !lockedReload) setOpen(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, busy, lockedReload]);

  const resetModal = () => {
    setStage('idle');
    setStageMessage('');
    setInspected(null);
    setConfirmed(false);
    setErrorMessage('');
    setResult(null);
  };

  const handleFileChosen = async (file?: File) => {
    resetModal();
    setOpen(true);
    setStage('validating');
    setStageMessage(`Checking integrity and schema of ${file?.name ?? 'backup'}…`);
    try {
      if (!file && readManaged) {
        setInspected(await readManaged());
        setStage('preview');
        return;
      }
      if (!file) throw new Error('Choose a backup file.');
      const { default: wasmUrl } = await import('sql.js/dist/sql-wasm.wasm?url');
      const bytes = new Uint8Array(await file.arrayBuffer());
      const info = await inspectSqliteDatabaseBytes(bytes, file.name + ' · ' + new Date(file.lastModified).toLocaleString(), {
        locateWasm: () => wasmUrl,
        stripCloudIntegrations: true,
      });
      setInspected(info);
      setStage('preview');
      setStageMessage('Validation passed. Review what will change before replacing your workspace.');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
      setStage('error');
    }
  };

  const handleConfirmImport = async () => {
    if (!inspected || !confirmed || busy) return;
    setErrorMessage('');
    const outcome = await executeSafeDatabaseImport({
      inspected,
      host,
      createRollbackBackup,
      onStage: (nextStage, detail) => {
        setStage(nextStage);
        if (detail) setStageMessage(detail);
      },
    });
    setResult(outcome);
    if (!outcome.ok) {
      setErrorMessage(outcome.error ?? 'Database import failed.');
      setStage('error');
    }
  };

  return (
    <>
      <button
        type="button"
        onClick={() => readManaged ? void handleFileChosen() : fileInputRef.current?.click()}
        className="inline-flex items-center gap-2 h-9 px-3.5 rounded-lg text-[12.5px] font-semibold transition-opacity hover:opacity-95 cursor-pointer"
        style={{ backgroundColor: 'var(--accent)', color: '#FFFFFF' }}
      >
        <FileUp className="w-3.5 h-3.5" />
        <span>{buttonLabel}</span>
      </button>

      <input
        ref={fileInputRef}
        type="file"
        hidden
        accept=".sqlite,.db,.sqlite3"
        aria-label="Choose StudyFlow SQLite database file"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void handleFileChosen(file);
        }}
      />

      {open && (
        <div
          className="fixed inset-0 z-[70] flex items-center justify-center p-4"
          style={{ backgroundColor: 'rgba(10, 15, 28, 0.72)', backdropFilter: 'blur(4px)' }}
          onClick={() => {
            if (!busy && !lockedReload) setOpen(false);
          }}
        >
          <div
            role="dialog"
            aria-modal="true"
            aria-labelledby="db-import-dialog-title"
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg rounded-2xl overflow-hidden shadow-2xl"
            style={{
              backgroundColor: 'var(--bg-elevated)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          >
            {/* Header */}
            <div
              className="px-5 py-4 flex items-center justify-between gap-3"
              style={{ borderBottom: '1px solid var(--border-subtle)' }}
            >
              <div className="flex items-center gap-2.5 min-w-0">
                <div
                  className="w-8 h-8 rounded-lg flex items-center justify-center shrink-0"
                  style={{ backgroundColor: 'var(--accent-soft)', color: 'var(--accent)' }}
                >
                  <Database className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h2 id="db-import-dialog-title" className="font-display text-[15px] font-semibold truncate">
                    {readManaged ? 'Restore backup' : 'Import StudyFlow Database'}
                  </h2>
                  <p className="text-[11.5px] text-[var(--text-muted)] truncate">
                    {inspected ? `${inspected.fileName} ${inspected.fileSizeBytes ? formatFileSize(inspected.fileSizeBytes) : ""}` : 'Validated local SQLite replacement'}
                  </p>
                </div>
              </div>
              {!busy && !lockedReload && (
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  aria-label="Close database import dialog"
                  className="w-8 h-8 rounded-lg flex items-center justify-center text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {/* Body */}
            <div className="p-5 space-y-4 max-h-[75vh] overflow-y-auto">
              {/* Validating / Progress View */}
              {busy && (
                <div className="py-4 space-y-4" role="status" aria-live="polite">
                  <div className="flex items-center gap-3">
                    <Loader2 className="w-5 h-5 animate-spin shrink-0" style={{ color: 'var(--accent)' }} />
                    <div className="text-[13px] font-medium text-[var(--text-primary)]">
                      {stageMessage || 'Processing database…'}
                    </div>
                  </div>
                  <div className="h-2 rounded-full overflow-hidden" style={{ backgroundColor: 'var(--bg-surface-subtle)' }}>
                    <div
                      className="h-full transition-all duration-300"
                      style={{
                        width: `${STAGE_PROGRESS[stage]}%`,
                        backgroundColor: 'var(--accent)',
                      }}
                    />
                  </div>
                  <div className="grid grid-cols-4 gap-1.5 text-[11px] text-center">
                    {(
                      [
                        { id: 'backing_up', label: '1. Backup' },
                        { id: 'staging', label: '2. Stage' },
                        { id: 'committing', label: '3. Switch' },
                        { id: 'verifying', label: '4. Verify' },
                      ] as const
                    ).map((s) => {
                      const active = STAGE_PROGRESS[stage] >= STAGE_PROGRESS[s.id];
                      return (
                        <div
                          key={s.id}
                          className="py-1 rounded-md font-medium"
                          style={{
                            backgroundColor: active ? 'var(--accent-soft)' : 'var(--bg-surface-subtle)',
                            color: active ? 'var(--accent)' : 'var(--text-muted)',
                          }}
                        >
                          {s.label}
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}

              {/* Preview & Confirmation View */}
              {stage === 'preview' && inspected && (
                <div className="space-y-4">
                  <div
                    className="rounded-xl p-3 flex items-center gap-2.5 text-[12px]"
                    style={{
                      backgroundColor: 'rgba(16, 185, 129, 0.1)',
                      border: '1px solid rgba(16, 185, 129, 0.28)',
                    }}
                  >
                    <ShieldCheck className="w-4 h-4 text-emerald-500 shrink-0" />
                    <div>
                      <strong className="text-[var(--text-primary)]">Integrity verified</strong>{' '}
                      <span className="text-[var(--text-secondary)]">
                        · {inspected.format === 'studyflow-v2' ? 'StudyFlow v2 Workspace' : 'Legacy v1 Migrated'} · SQLite integrity check OK
                      </span>
                    </div>
                  </div>

                  {/* Diff Table */}
                  <div
                    className="rounded-xl overflow-hidden"
                    style={{ border: '1px solid var(--border-subtle)' }}
                  >
                    <table className="w-full text-[12px]">
                      <thead>
                        <tr
                          style={{
                            backgroundColor: 'var(--bg-surface-subtle)',
                            borderBottom: '1px solid var(--border-subtle)',
                          }}
                        >
                          <th className="text-left py-2 px-3 font-semibold text-[var(--text-secondary)]">Collection</th>
                          <th className="text-right py-2 px-3 font-semibold text-[var(--text-muted)]">Current</th>
                          <th className="text-right py-2 px-3 font-semibold text-[var(--text-primary)]">Incoming</th>
                        </tr>
                      </thead>
                      <tbody>
                        {COUNT_ROWS.map((row) => {
                          const cur = currentCounts[row.key];
                          const inc = inspected.counts[row.key];
                          const changed = cur !== inc;
                          return (
                            <tr
                              key={row.key}
                              style={{ borderBottom: '1px solid var(--border-subtle)' }}
                            >
                              <td className="py-1.5 px-3 text-[var(--text-secondary)]">{row.label}</td>
                              <td className="py-1.5 px-3 text-right font-mono-num text-[var(--text-muted)]">{cur}</td>
                              <td
                                className="py-1.5 px-3 text-right font-mono-num font-semibold"
                                style={{ color: changed ? 'var(--accent)' : 'var(--text-primary)' }}
                              >
                                {inc}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  {(inspected.mergedSleepPairs > 0 || inspected.strippedCloudFields.length > 0) && (
                    <div
                      className="rounded-xl p-3 text-[11.5px] text-[var(--text-secondary)] space-y-1"
                      style={{ backgroundColor: 'var(--bg-surface-subtle)', border: '1px solid var(--border-subtle)' }}
                    >
                      {inspected.mergedSleepPairs > 0 && (
                        <div>• Normalized {inspected.mergedSleepPairs} legacy overnight sleep block pair(s).</div>
                      )}
                      {inspected.strippedCloudFields.length > 0 && (
                        <div>• Offline-safe cleanup: removed {inspected.strippedCloudFields.join(', ')}.</div>
                      )}
                    </div>
                  )}

                  <label className="flex items-start gap-2.5 p-3 rounded-xl cursor-pointer text-[12px]" style={{ backgroundColor: 'var(--bg-surface-subtle)', border: '1px solid var(--border-subtle)' }}>
                    <input
                      type="checkbox"
                      checked={confirmed}
                      onChange={(e) => setConfirmed(e.target.checked)}
                      className="mt-0.5 rounded accent-[var(--accent)]"
                    />
                    <span className="text-[var(--text-secondary)]">
                      I understand this replaces my current local workspace after automatically saving a restorable rollback copy first.
                    </span>
                  </label>
                </div>
              )}

              {/* Complete View */}
              {stage === 'complete' && result?.ok && (
                <div className="space-y-3" role="status">
                  <div className="flex items-start gap-3">
                    <CheckCircle2 className="w-6 h-6 text-emerald-500 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <h3 className="text-[14px] font-semibold text-[var(--text-primary)]">
                        Database imported successfully
                      </h3>
                      <p className="text-[12.5px] text-[var(--text-secondary)]">
                        Your local StudyFlow workspace has been switched atomically and verified. Reload to load the imported workspace.
                      </p>
                    </div>
                  </div>
                  {result.rollbackBackupPath && (
                    <div
                      className="rounded-xl p-3 text-[11.5px] space-y-1"
                      style={{ backgroundColor: 'var(--bg-surface-subtle)', border: '1px solid var(--border-subtle)' }}
                    >
                      <div className="font-semibold text-[var(--text-primary)]">Rollback backup saved at:</div>
                      <div className="font-mono text-[11px] text-[var(--text-secondary)] break-all">
                        {result.rollbackBackupPath}
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Error / Rollback View */}
              {stage === 'error' && (
                <div className="space-y-3" role="alert">
                  <div
                    className="rounded-xl p-3.5 flex items-start gap-3"
                    style={{
                      backgroundColor: 'rgba(225, 29, 72, 0.1)',
                      border: '1px solid rgba(225, 29, 72, 0.3)',
                    }}
                  >
                    <AlertTriangle className="w-5 h-5 text-rose-500 shrink-0 mt-0.5" />
                    <div className="space-y-1">
                      <div className="text-[13px] font-semibold text-[var(--text-primary)]">
                        {lockedReload
                          ? 'Verification failed — reload required'
                          : 'Database import could not complete'}
                      </div>
                      <p className="text-[12px] text-[var(--text-secondary)]">{errorMessage}</p>
                    </div>
                  </div>
                  {!result || result.rolledBack ? (
                    <p className="text-[12px] text-[var(--text-muted)]">
                      Your existing StudyFlow workspace was verified safe and unchanged.
                      {result?.rollbackBackupPath ? ` Safety backup preserved at: ${result.rollbackBackupPath}` : ''}
                    </p>
                  ) : (
                    <div
                      className="rounded-xl p-3 text-[12px] space-y-1.5"
                      style={{ backgroundColor: 'var(--bg-surface-subtle)', border: '1px solid var(--border-subtle)' }}
                    >
                      <p className="text-[var(--text-primary)] font-medium">
                        Further edits in this window have been locked to prevent overwriting on-disk data. Reload StudyFlow to inspect the active database.
                      </p>
                      {result.rollbackBackupPath && (
                        <div className="text-[11.5px] text-[var(--text-secondary)]">
                          <span className="font-semibold text-[var(--text-primary)]">Safety backup preserved at: </span>
                          <span className="font-mono break-all">{result.rollbackBackupPath}</span>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Footer */}
            <div
              className="px-5 py-3.5 flex items-center justify-end gap-2"
              style={{ borderTop: '1px solid var(--border-subtle)', backgroundColor: 'var(--bg-surface-subtle)' }}
            >
              {stage === 'preview' && (
                <>
                  <button
                    type="button"
                    onClick={() => setOpen(false)}
                    className="h-9 px-3.5 rounded-lg text-[12.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={!confirmed}
                    onClick={() => void handleConfirmImport()}
                    className="h-9 px-4 rounded-lg text-[12.5px] font-semibold text-white disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                    style={{ backgroundColor: 'var(--accent)' }}
                  >
                    Replace Workspace
                  </button>
                </>
              )}

              {stage === 'complete' && (
                <button
                  type="button"
                  onClick={() => {
                    if (onCompleteReload) onCompleteReload();
                    else window.location.reload();
                  }}
                  className="h-9 px-4 rounded-lg text-[12.5px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                  style={{ backgroundColor: 'var(--accent)' }}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Reload StudyFlow</span>
                </button>
              )}

              {stage === 'error' && (
                lockedReload ? (
                  <button
                    type="button"
                    onClick={() => {
                      if (onCompleteReload) onCompleteReload();
                      else window.location.reload();
                    }}
                    className="h-9 px-4 rounded-lg text-[12.5px] font-semibold text-white inline-flex items-center gap-1.5 cursor-pointer"
                    style={{ backgroundColor: 'var(--accent)' }}
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Reload StudyFlow</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => readManaged ? void handleFileChosen() : fileInputRef.current?.click()}
                      className="h-9 px-3.5 rounded-lg text-[12.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)] cursor-pointer"
                      style={{ border: '1px solid var(--border-subtle)' }}
                    >
                      Choose Another File
                    </button>
                    <button
                      type="button"
                      onClick={() => setOpen(false)}
                      className="h-9 px-4 rounded-lg text-[12.5px] font-semibold text-white cursor-pointer"
                      style={{ backgroundColor: 'var(--accent)' }}
                    >
                      Close
                    </button>
                  </>
                )
              )}
            </div>
          </div>
        </div>
      )}
    </>
  );
};
