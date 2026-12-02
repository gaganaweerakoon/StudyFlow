import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Clock,
  CloudUpload,
  Eye,
  FileText,
  HardDrive,
  Loader2,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  confirmDriveRestore,
  createDriveBackupVersion,
  listDriveBackups,
  prepareDriveRestorePreview,
} from './backupEngine';
import type { MockGoogleDriveAppDataAdapter } from './mockAdapter';
import {
  DEFAULT_MAX_DRIVE_BACKUP_BYTES,
  type DriveBackupErrorInfo,
  type DriveBackupVersionSummary,
  type DriveRestorePreview,
  type DriveUploadReceipt,
} from './types';

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

interface DriveBackupSettingsCardProps {
  accountSub: string | null;
  transport: MockGoogleDriveAppDataAdapter;
  onBusyChange: (busy: boolean) => void;
}

export function DriveBackupSettingsCard({ accountSub: connectedSub, transport, onBusyChange }: DriveBackupSettingsCardProps) {
  const {
    focusTimer,
    getBackupWorkspaceState,
    restoreWorkspaceFromBackup,
    pushToast,
  } = useApp();

  const [versions, setVersions] = useState<DriveBackupVersionSummary[]>([]);
  const [lastReceipt, setLastReceipt] = useState<DriveUploadReceipt | null>(null);
  const [lastVerifiedPayloadSha, setLastVerifiedPayloadSha] = useState<string | null>(null);
  const [pendingRetry, setPendingRetry] = useState<{
    idempotencyKey?: string;
    backupId?: string;
    createdAt?: string;
  } | null>(null);

  const [busy, setBusy] = useState(false);
  const [statusMessage, setStatusMessage] = useState('');
  const [errorInfo, setErrorInfo] = useState<DriveBackupErrorInfo | null>(null);

  // Restore preview modal state (in-memory only; zero local writes until explicit Confirm).
  const [preview, setPreview] = useState<DriveRestorePreview | null>(null);
  const [ackUnsyncedOverwrite, setAckUnsyncedOverwrite] = useState(false);
  const [restoreBusy, setRestoreBusy] = useState(false);
  const [restoreModalError, setRestoreModalError] = useState<string | null>(null);
  const previewDialogRef = useRef<HTMLDialogElement>(null);

  const refreshVersions = useCallback(async (accountSub: string) => {
    const listed = await listDriveBackups({ transport, expectedAccountSub: accountSub });
    if (listed.ok) {
      setVersions(listed.versions);
    } else {
      setErrorInfo(listed.error);
    }
  }, [transport]);

  useEffect(() => {
    if (connectedSub) void refreshVersions(connectedSub);
  }, [connectedSub, refreshVersions]);

  const handleManualBackup = async () => {
    if (!connectedSub || busy) return;
    setBusy(true);
    onBusyChange(true);
    setErrorInfo(null);
    setStatusMessage('');
    try {
      const { snapshot } = getBackupWorkspaceState();
      const result = await createDriveBackupVersion({
        transport,
        workspace: snapshot,
        expectedAccountSub: connectedSub,
        idempotencyKey: pendingRetry?.idempotencyKey,
        backupId: pendingRetry?.backupId,
        createdAt: pendingRetry?.createdAt,
      });
      if (result.ok) {
        setPendingRetry(null);
        setLastReceipt(result.receipt);
        setLastVerifiedPayloadSha(result.payloadSha256);
        await refreshVersions(connectedSub);
        const note = result.receipt.deduplicated
          ? 'Verified existing snapshot in mock appDataFolder (deduplicated retry — 0 duplicate versions).'
          : `Verified mock backup ${result.receipt.backupId} (${formatBytes(result.receipt.byteLength)}) in in-memory appDataFolder.`;
        setStatusMessage(note);
        pushToast('Mock Drive backup verified (in-memory preview only)');
      } else {
        setErrorInfo(result.error);
        if (result.retryIdempotencyKey) {
          setPendingRetry({
            idempotencyKey: result.retryIdempotencyKey,
            backupId: result.retryBackupId,
            createdAt: result.retryCreatedAt,
          });
        }
      }
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  };

  const handleOpenRestorePreview = async (driveFileId: string) => {
    if (!connectedSub || busy) return;
    setBusy(true);
    onBusyChange(true);
    setErrorInfo(null);
    setRestoreModalError(null);
    setAckUnsyncedOverwrite(false);
    try {
      const { snapshot, revision } = getBackupWorkspaceState();
      const res = await prepareDriveRestorePreview({
        transport,
        driveFileId,
        expectedAccountSub: connectedSub,
        currentWorkspace: snapshot,
        currentRevision: revision,
        activeFocusRunning: focusTimer.running,
        lastVerifiedBackupPayloadSha256: lastVerifiedPayloadSha,
      });
      if (res.ok) {
        setPreview(res.preview);
        previewDialogRef.current?.showModal();
      } else {
        setErrorInfo(res.error);
      }
    } finally {
      setBusy(false);
      onBusyChange(false);
    }
  };

  const handleCancelRestorePreview = () => {
    previewDialogRef.current?.close();
    setPreview(null);
    setAckUnsyncedOverwrite(false);
    setRestoreModalError(null);
    setStatusMessage('Restore preview cancelled. Zero local writes were made.');
  };

  const handleConfirmRestore = async () => {
    if (!preview || !connectedSub || restoreBusy) return;
    setRestoreBusy(true);
    onBusyChange(true);
    setRestoreModalError(null);
    try {
      const { snapshot, revision } = getBackupWorkspaceState();
      const result = await confirmDriveRestore({
        preview,
        transport,
        currentAccountSub: connectedSub,
        currentWorkspace: snapshot,
        currentRevision: revision,
        activeFocusRunning: focusTimer.running,
        applyAtomicRestore: restoreWorkspaceFromBackup,
      });
      if (result.ok) {
        previewDialogRef.current?.close();
        setPreview(null);
        setAckUnsyncedOverwrite(false);
        setLastVerifiedPayloadSha(preview.envelope.payloadSha256);
        setStatusMessage(
          `Restored backup ${preview.backupId} cleanly with local PDF bytes preserved.`,
        );
      } else {
        setRestoreModalError(result.error.message);
      }
    } finally {
      setRestoreBusy(false);
      onBusyChange(false);
    }
  };

  const confirmDisabled =
    restoreBusy ||
    !connectedSub ||
    !preview ||
    focusTimer.running ||
    (preview.hasUnsyncedLocalChanges && !ackUnsyncedOverwrite);

  return (
    <section className="space-y-3 border-t border-[var(--border-subtle)] pt-4" aria-label="Google Drive Backup">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 font-display text-[15px] font-semibold text-[var(--text-primary)]">
            <HardDrive className="w-4 h-4" aria-hidden="true" />
            Google Drive Backup
          </h3>
          <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
            Manually create or preview a mock backup. Includes local PDF bytes up to {formatBytes(DEFAULT_MAX_DRIVE_BACKUP_BYTES)}.
          </p>
          <p className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
            Google credentials, saved Pip memory, chats, and PDF-note recovery journals stay out of the backup.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            disabled={!connectedSub || busy}
            onClick={() => void handleManualBackup()}
            className="inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-[12.5px] font-medium disabled:opacity-60"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CloudUpload className="w-3.5 h-3.5" />}
            {pendingRetry ? 'Retry backup (Mock)' : 'Back up now (Mock)'}
          </button>
          <button
            type="button"
            disabled={!connectedSub || busy}
            onClick={() => { if (connectedSub) void refreshVersions(connectedSub); }}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3.5 py-2 text-[12.5px] font-medium text-[var(--text-secondary)] disabled:opacity-60"
          >
            <RefreshCw className="w-3.5 h-3.5" /> Refresh backups
          </button>
        </div>
      </div>
      <div className="space-y-3">
        {lastReceipt && (
          <div
            className="rounded-lg px-3 py-2 text-[11.5px] text-[var(--text-secondary)] flex flex-wrap items-center justify-between gap-2"
            style={{
              backgroundColor: 'var(--bg-surface)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            <span>
              Last mock receipt: <code className="font-mono-num">{lastReceipt.backupId}</code> ·{' '}
              {formatBytes(lastReceipt.byteLength)} · SHA-256{' '}
              <code className="font-mono-num">{lastReceipt.payloadSha256.slice(0, 12)}…</code>
            </span>
            <span className="text-[11px] text-amber-600 dark:text-amber-400">
              In-memory only (not real Drive)
            </span>
          </div>
        )}

        {(errorInfo || statusMessage) && (
          <div
            role={errorInfo ? 'alert' : 'status'}
            className={`rounded-lg px-3 py-2 text-[12px] flex items-start gap-2 ${
              errorInfo
                ? 'bg-rose-500/10 text-rose-600 dark:text-rose-400'
                : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
            }`}
            style={{
              border: errorInfo
                ? '1px solid rgba(225, 29, 72, 0.3)'
                : '1px solid var(--border-subtle)',
            }}
          >
            {errorInfo && <AlertTriangle className="w-3.5 h-3.5 mt-0.5 shrink-0" />}
            <span>{errorInfo ? errorInfo.message : statusMessage}</span>
          </div>
        )}

        {/* Version List */}
        {connectedSub && (
          <div className="space-y-2 pt-1">
            <div className="text-[12px] font-semibold text-[var(--text-primary)]">
              Session Mock Versions ({versions.length})
            </div>
            {versions.length === 0 ? (
              <p className="text-[12px] text-[var(--text-muted)]">
                No mock backup versions in this session yet. Click &ldquo;Back up now (Mock)&rdquo; to create a
                verified versioned snapshot.
              </p>
            ) : (
              <div className="space-y-1.5 max-h-56 overflow-y-auto pr-1">
                {versions.map((ver) => (
                  <div
                    key={ver.driveFileId}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg px-3 py-2 text-[12px]"
                    style={{
                      backgroundColor: 'var(--bg-surface)',
                      border: '1px solid var(--border-subtle)',
                    }}
                  >
                    <div className="min-w-0">
                      <div className="font-medium text-[var(--text-primary)] flex items-center gap-2">
                        <span className="font-mono-num">{ver.backupId}</span>
                        <span className="text-[11px] text-[var(--text-muted)]">
                          {new Date(ver.createdAt).toLocaleString()}
                        </span>
                      </div>
                      <div className="text-[11px] text-[var(--text-muted)] font-mono-num">
                        {formatBytes(ver.byteLength)}
                        {ver.stats
                          ? ` · ${ver.stats.subjects} subjects · ${ver.stats.notes} notes (${ver.stats.pdfNotes} PDFs, ${formatBytes(ver.stats.pdfTotalBytes)})`
                          : ''}
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleOpenRestorePreview(ver.driveFileId)}
                      className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-[12px] font-medium text-[var(--accent)] hover:bg-[var(--accent-soft)] transition-colors shrink-0"
                    >
                      <Eye className="w-3.5 h-3.5" />
                      <span>Preview restore</span>
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Preview-First Restore Confirmation Modal (Zero local writes on Cancel) */}
      <dialog
        ref={previewDialogRef}
        onCancel={(event) => {
          event.preventDefault();
          if (!restoreBusy) {
            handleCancelRestorePreview();
          }
        }}
        className="m-auto w-[min(520px,calc(100vw-2rem))] rounded-xl p-0 bg-[var(--bg-elevated)] text-[var(--text-primary)] backdrop:bg-black/60 shadow-xl"
        style={{ border: '1px solid var(--border-subtle)' }}
      >
        <div
          className="flex items-center justify-between gap-3 px-5 py-4"
          style={{ borderBottom: '1px solid var(--border-subtle)' }}
        >
          <div className="flex items-center gap-2">
            <RotateCcw className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
            <h3 className="font-display text-[15px] font-semibold">
              Preview Restore (No Local Changes Yet)
            </h3>
          </div>
          <button
            type="button"
            aria-label="Cancel restore preview"
            onClick={handleCancelRestorePreview}
            className="p-1 rounded-lg text-[var(--text-muted)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-surface-hover)]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {preview && (
          <div className="p-5 space-y-3.5 text-[12.5px]">
            <div className="text-[12px] text-[var(--text-muted)]">
              Backup <code className="font-mono-num text-[var(--text-primary)]">{preview.backupId}</code> ·{' '}
              {new Date(preview.createdAt).toLocaleString()} · {formatBytes(preview.byteLength)} · Checksum verified
            </div>

            <div
              className="rounded-lg overflow-hidden text-[12px]"
              style={{ border: '1px solid var(--border-subtle)' }}
            >
              <div
                className="grid grid-cols-3 px-3 py-2 font-semibold text-[var(--text-secondary)]"
                style={{ backgroundColor: 'var(--bg-surface-subtle)' }}
              >
                <span>Data</span>
                <span className="text-right">In Backup</span>
                <span className="text-right">Current Local</span>
              </div>
              {[
                { label: 'Subjects', remote: preview.remoteStats.subjects, local: preview.localStats.subjects },
                { label: 'Notes', remote: preview.remoteStats.notes, local: preview.localStats.notes },
                {
                  label: 'Local PDFs',
                  remote: `${preview.remoteStats.pdfNotes} (${formatBytes(preview.remoteStats.pdfTotalBytes)})`,
                  local: `${preview.localStats.pdfNotes} (${formatBytes(preview.localStats.pdfTotalBytes)})`,
                },
                { label: 'Tasks', remote: preview.remoteStats.tasks, local: preview.localStats.tasks },
                { label: 'Calendar Sessions', remote: preview.remoteStats.sessions, local: preview.localStats.sessions },
                { label: 'Exams', remote: preview.remoteStats.exams, local: preview.localStats.exams },
                { label: 'Flashcards', remote: preview.remoteStats.flashcards, local: preview.localStats.flashcards },
              ].map((row) => (
                <div
                  key={row.label}
                  className="grid grid-cols-3 px-3 py-1.5 border-t border-[var(--border-subtle)]"
                >
                  <span className="text-[var(--text-primary)] flex items-center gap-1.5">
                    {row.label === 'Local PDFs' && <FileText className="w-3 h-3 text-[var(--text-muted)]" />}
                    {row.label}
                  </span>
                  <span className="text-right font-mono-num text-[var(--text-primary)]">{row.remote}</span>
                  <span className="text-right font-mono-num text-[var(--text-muted)]">{row.local}</span>
                </div>
              ))}
            </div>

            {focusTimer.running && (
              <div
                role="alert"
                className="rounded-lg p-3 text-[12px] bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-start gap-2"
                style={{ border: '1px solid rgba(225, 29, 72, 0.3)' }}
              >
                <Clock className="w-4 h-4 mt-0.5 shrink-0" />
                <span>
                  An active focus timer is running. Pause or finish your focus session before confirming restore.
                </span>
              </div>
            )}

            {preview.hasUnsyncedLocalChanges && (
              <label
                className="flex items-start gap-2.5 p-3 rounded-lg cursor-pointer bg-amber-500/10"
                style={{ border: '1px solid rgba(217, 119, 6, 0.35)' }}
              >
                <input
                  type="checkbox"
                  checked={ackUnsyncedOverwrite}
                  onChange={(e) => setAckUnsyncedOverwrite(e.target.checked)}
                  className="mt-0.5 h-4 w-4 rounded accent-amber-600 shrink-0"
                />
                <span className="text-[12px]">
                  <span className="block font-semibold text-[var(--text-primary)]">
                    Unsynced local changes detected
                  </span>
                  <span className="block text-[var(--text-muted)] mt-0.5">
                    Your local workspace differs from the last verified backup. Confirm that you want to replace it
                    (your prior local workspace is kept as a one-step rollback copy).
                  </span>
                </span>
              </label>
            )}

            {restoreModalError && (
              <div
                role="alert"
                className="rounded-lg p-3 text-[12px] bg-rose-500/10 text-rose-600 dark:text-rose-400 flex items-start gap-2"
                style={{ border: '1px solid rgba(225, 29, 72, 0.3)' }}
              >
                <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
                <span>{restoreModalError}</span>
              </div>
            )}
          </div>
        )}

        <div
          className="flex items-center justify-end gap-2.5 px-5 py-3.5"
          style={{ borderTop: '1px solid var(--border-subtle)' }}
        >
          <button
            type="button"
            disabled={restoreBusy}
            onClick={handleCancelRestorePreview}
            className="px-3.5 py-2 rounded-lg text-[12.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)]"
            style={{
              backgroundColor: 'var(--bg-surface-subtle)',
              border: '1px solid var(--border-subtle)',
            }}
          >
            Cancel (0 writes)
          </button>
          <button
            type="button"
            disabled={confirmDisabled}
            onClick={() => void handleConfirmRestore()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-[12.5px] font-semibold disabled:opacity-45"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            {restoreBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RotateCcw className="w-3.5 h-3.5" />}
            <span>{restoreBusy ? 'Restoring…' : 'Confirm restore'}</span>
          </button>
        </div>
      </dialog>
    </section>
  );
}
