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
    <section
      aria-label="Google Drive Backup"
      className="flex flex-col rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-4"
    >
      {/* Service Header */}
      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="mt-0.5 grid h-8 w-8 shrink-0 place-items-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-emerald-600 dark:text-emerald-400"
        >
          <HardDrive className="h-4 w-4" />
        </span>
        <div className="min-w-0">
          <h4 className="font-display text-[14px] font-semibold text-[var(--text-primary)]">
            Drive Backup
          </h4>
          <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
            Save versioned mock snapshots with local PDF bytes up to {formatBytes(DEFAULT_MAX_DRIVE_BACKUP_BYTES)}.
          </p>
        </div>
      </div>

      {/* Aligned Action Row */}
      <div className="mt-3.5 flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={!connectedSub || busy}
          onClick={() => void handleManualBackup()}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12.5px] font-medium whitespace-nowrap transition-opacity hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
          style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
        >
          {busy ? (
            <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
          ) : (
            <CloudUpload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          )}
          {pendingRetry ? 'Retry backup (Mock)' : 'Back up now (Mock)'}
        </button>
        <button
          type="button"
          disabled={!connectedSub || busy}
          onClick={() => { if (connectedSub) void refreshVersions(connectedSub); }}
          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[12px] font-medium whitespace-nowrap text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <RefreshCw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          Refresh backups
        </button>
      </div>

      {lastReceipt && (
        <div
          className="mt-3 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[11.5px] text-[var(--text-secondary)]"
        >
          <span className="min-w-0 break-words">
            Receipt <code className="font-mono-num text-[var(--text-primary)]">{lastReceipt.backupId}</code> ·{' '}
            <span className="font-mono-num">{formatBytes(lastReceipt.byteLength)}</span> · SHA-256{' '}
            <code className="font-mono-num">{lastReceipt.payloadSha256.slice(0, 12)}…</code>
          </span>
          <span className="shrink-0 text-[11px] font-medium text-amber-700 dark:text-amber-400">
            In-memory only
          </span>
        </div>
      )}

      {(errorInfo || statusMessage) && (
        <div
          role={errorInfo ? 'alert' : 'status'}
          className={`mt-3 flex items-start gap-2 rounded-lg px-3 py-2 text-[12px] ${
            errorInfo
              ? 'bg-rose-500/10 text-rose-700 dark:text-rose-400'
              : 'bg-[var(--bg-surface)] text-[var(--text-secondary)]'
          }`}
          style={{
            border: errorInfo
              ? '1px solid rgba(225, 29, 72, 0.28)'
              : '1px solid var(--border-subtle)',
          }}
        >
          {errorInfo && <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
          <span className="min-w-0 break-words">
            {errorInfo ? errorInfo.message : statusMessage}
          </span>
        </div>
      )}

      {/* Session Versions */}
      <div className="mt-4 flex flex-1 flex-col border-t border-[var(--border-subtle)] pt-3.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-[12px] font-medium text-[var(--text-secondary)]">
            Session mock versions
          </span>
          <span className="font-mono-num text-[11px] text-[var(--text-muted)]">
            {connectedSub ? `${versions.length} saved` : 'Disconnected'}
          </span>
        </div>

        <div className="mt-2.5 max-h-60 overflow-y-auto divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
          {!connectedSub ? (
            <p className="px-3 py-3 text-[12px] text-[var(--text-muted)]">
              Connect Google above to create snapshots or preview a restore.
            </p>
          ) : versions.length === 0 ? (
            <p className="px-3 py-3 text-[12px] text-[var(--text-muted)]">
              No mock backup versions in this session yet. Click &ldquo;Back up now (Mock)&rdquo; to create a
              verified versioned snapshot.
            </p>
          ) : (
            versions.map((ver) => (
              <div
                key={ver.driveFileId}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2.5 text-[12px]"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 font-medium text-[var(--text-primary)]">
                    <span className="font-mono-num truncate">{ver.backupId}</span>
                    <span className="text-[11px] font-normal text-[var(--text-muted)]">
                      {new Date(ver.createdAt).toLocaleString()}
                    </span>
                  </div>
                  <div className="mt-0.5 font-mono-num text-[11px] text-[var(--text-muted)]">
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
                  className="inline-flex min-h-[32px] shrink-0 items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12px] font-medium whitespace-nowrap text-[var(--accent)] transition-colors hover:bg-[var(--accent-soft)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:opacity-45"
                >
                  <Eye className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Preview restore</span>
                </button>
              </div>
            ))
          )}
        </div>

        <p className="mt-auto pt-3 text-[11px] leading-relaxed text-[var(--text-muted)]">
          Credentials, saved Pip memory, chats, and PDF-note recovery journals stay local.
        </p>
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
          <div className="flex min-w-0 items-center gap-2">
            <RotateCcw className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} aria-hidden="true" />
            <h3 className="font-display text-[15px] font-semibold truncate">
              Preview Restore (No Local Changes Yet)
            </h3>
          </div>
          <button
            type="button"
            aria-label="Cancel restore preview"
            onClick={handleCancelRestorePreview}
            className="shrink-0 rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {preview && (
          <div className="p-5 space-y-3.5 text-[12.5px]">
            <div className="text-[12px] text-[var(--text-muted)] break-words">
              Backup <code className="font-mono-num text-[var(--text-primary)]">{preview.backupId}</code> ·{' '}
              {new Date(preview.createdAt).toLocaleString()} ·{' '}
              <span className="font-mono-num">{formatBytes(preview.byteLength)}</span> · Checksum verified
            </div>

            <div
              className="overflow-hidden rounded-lg text-[12px]"
              style={{ border: '1px solid var(--border-subtle)' }}
            >
              <div
                className="grid grid-cols-3 gap-2 px-3 py-2 font-semibold text-[var(--text-secondary)]"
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
                  className="grid grid-cols-3 gap-2 border-t border-[var(--border-subtle)] px-3 py-1.5"
                >
                  <span className="flex min-w-0 items-center gap-1.5 text-[var(--text-primary)]">
                    {row.label === 'Local PDFs' && (
                      <FileText className="h-3 w-3 shrink-0 text-[var(--text-muted)]" aria-hidden="true" />
                    )}
                    <span className="truncate">{row.label}</span>
                  </span>
                  <span className="text-right font-mono-num text-[var(--text-primary)]">{row.remote}</span>
                  <span className="text-right font-mono-num text-[var(--text-muted)]">{row.local}</span>
                </div>
              ))}
            </div>

            {focusTimer.running && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg bg-rose-500/10 p-3 text-[12px] text-rose-700 dark:text-rose-400"
                style={{ border: '1px solid rgba(225, 29, 72, 0.3)' }}
              >
                <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>
                  An active focus timer is running. Pause or finish your focus session before confirming restore.
                </span>
              </div>
            )}

            {preview.hasUnsyncedLocalChanges && (
              <label
                className="flex cursor-pointer items-start gap-2.5 rounded-lg bg-amber-500/10 p-3"
                style={{ border: '1px solid rgba(217, 119, 6, 0.35)' }}
              >
                <input
                  type="checkbox"
                  checked={ackUnsyncedOverwrite}
                  onChange={(e) => setAckUnsyncedOverwrite(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded accent-amber-600 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                />
                <span className="min-w-0 text-[12px]">
                  <span className="block font-semibold text-[var(--text-primary)]">
                    Unsynced local changes detected
                  </span>
                  <span className="mt-0.5 block text-[var(--text-muted)]">
                    Your local workspace differs from the last verified backup. Confirm that you want to replace it
                    (your prior local workspace is kept as a one-step rollback copy).
                  </span>
                </span>
              </label>
            )}

            {restoreModalError && (
              <div
                role="alert"
                className="flex items-start gap-2 rounded-lg bg-rose-500/10 p-3 text-[12px] text-rose-700 dark:text-rose-400"
                style={{ border: '1px solid rgba(225, 29, 72, 0.3)' }}
              >
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span>{restoreModalError}</span>
              </div>
            )}
          </div>
        )}

        <div
          className="flex flex-wrap items-center justify-end gap-2.5 px-5 py-3.5"
          style={{ borderTop: '1px solid var(--border-subtle)' }}
        >
          <button
            type="button"
            disabled={restoreBusy}
            onClick={handleCancelRestorePreview}
            className="min-h-[36px] rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium whitespace-nowrap text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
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
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[12.5px] font-semibold whitespace-nowrap transition-opacity hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
          >
            {restoreBusy ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
            ) : (
              <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{restoreBusy ? 'Restoring…' : 'Confirm restore'}</span>
          </button>
        </div>
      </dialog>
    </section>
  );
}
