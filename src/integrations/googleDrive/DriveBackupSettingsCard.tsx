import React, { useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CloudUpload,
  Eye,
  FileText,
  HardDrive,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Unlink,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  confirmDriveRestore,
  createDriveBackupVersion,
  listDriveBackups,
  prepareDriveRestorePreview,
} from './backupEngine';
import { getBrowserPreviewDriveAdapter } from './mockAdapter';
import {
  DEFAULT_MAX_DRIVE_BACKUP_BYTES,
  GOOGLE_DRIVE_APPDATA_SCOPE,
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

export const DriveBackupSettingsCard: React.FC = () => {
  const {
    focusTimer,
    getBackupWorkspaceState,
    restoreWorkspaceFromBackup,
    pushToast,
  } = useApp();

  const transport = useMemo(() => getBrowserPreviewDriveAdapter(), []);

  // Strictly in-memory session state for Phase 2A mock preview (never persisted as fake real cloud state).
  const [connectedSub, setConnectedSub] = useState<string | null>(null);
  const [connectedLabel, setConnectedLabel] = useState<string>('');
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

  const refreshVersions = async (accountSub: string) => {
    const listed = await listDriveBackups({ transport, expectedAccountSub: accountSub });
    if (listed.ok) {
      setVersions(listed.versions);
    } else {
      setErrorInfo(listed.error);
    }
  };

  const handleConnectMock = async () => {
    setBusy(true);
    setErrorInfo(null);
    setStatusMessage('');
    try {
      const sub = 'mock-drive-student-sub-001';
      const label = 'preview.student@example.test';
      transport.setAuthContext({
        accountSub: sub,
        accountLabel: label,
        grantedScopes: [GOOGLE_DRIVE_APPDATA_SCOPE],
      });
      setConnectedSub(sub);
      setConnectedLabel(label);
      await refreshVersions(sub);
      setStatusMessage(
        'Connected to in-memory mock Drive appDataFolder (preview only — no real Google Drive account is used).',
      );
      pushToast('Drive backup mock session started (in-memory preview)');
    } finally {
      setBusy(false);
    }
  };

  const handleDisconnectMock = async () => {
    setBusy(true);
    setErrorInfo(null);
    try {
      await transport.revokeLocalSession();
      setConnectedSub(null);
      setConnectedLabel('');
      setVersions([]);
      setLastReceipt(null);
      setLastVerifiedPayloadSha(null);
      setPendingRetry(null);
      setPreview(null);
      setStatusMessage('Disconnected mock Drive backup session. Local workspace data was not changed.');
      pushToast('Mock Drive backup session disconnected');
    } finally {
      setBusy(false);
    }
  };

  const handleManualBackup = async () => {
    if (!connectedSub) return;
    setBusy(true);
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
    }
  };

  const handleOpenRestorePreview = async (driveFileId: string) => {
    if (!connectedSub) return;
    setBusy(true);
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
    if (!preview) return;
    setRestoreBusy(true);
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
    }
  };

  const confirmDisabled =
    restoreBusy ||
    !preview ||
    focusTimer.running ||
    (preview.hasUnsyncedLocalChanges && !ackUnsyncedOverwrite);

  return (
    <div
      className="space-y-4 pt-4"
      style={{ borderTop: '1px solid var(--border-subtle)' }}
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-display text-[15px] font-semibold text-[var(--text-primary)]">
            Google Drive Backup (appDataFolder)
          </h3>
          <p className="text-[12px] text-[var(--text-muted)] mt-0.5">
            Opt-in manual versioned snapshots stored privately in Google Drive&apos;s hidden appDataFolder.
            No Firestore storage and no automatic live cross-device sync.
          </p>
        </div>
        <span
          className="font-mono-num text-[11px] px-2 py-0.5 rounded shrink-0"
          style={{
            backgroundColor: 'var(--bg-surface-subtle)',
            border: '1px solid var(--border-subtle)',
            color: 'var(--text-secondary)',
          }}
        >
          drive.appdata only
        </span>
      </div>

      {/* Explicit Mock Mode Notice — never implies durable real cloud storage */}
      <div
        className="rounded-xl p-3.5 space-y-1.5"
        style={{
          backgroundColor: 'var(--bg-surface-subtle)',
          border: '1px solid var(--border-subtle)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-[12.5px] font-semibold text-[var(--text-primary)]">
            <ShieldCheck className="w-4 h-4 shrink-0" style={{ color: 'var(--accent)' }} />
            <span>Preview Mock Adapter — Not Real Google Drive Storage</span>
          </div>
          <span className="font-mono-num text-[11px] text-amber-600 dark:text-amber-400">
            In-memory session only
          </span>
        </div>
        <p className="text-[12px] text-[var(--text-muted)] leading-relaxed">
          This preview uses a local mock Drive <code className="font-mono-num">appDataFolder</code> adapter with
          synthetic session state and zero live Google credentials. It does <strong>not</strong> upload to real Google
          Drive, and mock versions reset when this page reloads. Use <strong>Export Workspace JSON</strong> above for
          a real local archive file.
        </p>
        <p className="text-[11.5px] text-[var(--text-muted)]">
          Includes study data and local PDF bytes (max {formatBytes(DEFAULT_MAX_DRIVE_BACKUP_BYTES)}). Excludes OAuth
          tokens, API keys, Pip chats, PDF-note recovery journals, and unnecessary Google identifiers.
        </p>
      </div>

      {/* Opt-In Session Controls */}
      <div
        className="rounded-xl p-4 space-y-3"
        style={{
          backgroundColor: 'var(--bg-surface-subtle)',
          border: '1px solid var(--border-subtle)',
        }}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div
              className="w-9 h-9 rounded-full flex items-center justify-center shrink-0"
              style={{
                backgroundColor: 'var(--bg-surface)',
                border: '1px solid var(--border-subtle)',
              }}
            >
              <HardDrive className="w-4 h-4" style={{ color: 'var(--accent)' }} />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 text-[13px] font-semibold text-[var(--text-primary)]">
                <span>{connectedSub ? 'Mock appDataFolder session active' : 'Drive backup disabled'}</span>
                {connectedSub && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-amber-600 dark:text-amber-400">
                    <CheckCircle2 className="w-3 h-3" />
                    Simulated (Mock)
                  </span>
                )}
              </div>
              <div className="text-[12px] text-[var(--text-muted)] truncate">
                {connectedSub
                  ? `${connectedLabel} · Manual backup only (auto cadence off) · ${versions.length} session version${versions.length === 1 ? '' : 's'}`
                  : 'Opt in separately from Calendar sync to test manual versioned backup and preview-first restore.'}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!connectedSub ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleConnectMock()}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-[12.5px] font-medium disabled:opacity-60"
                style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CloudUpload className="w-3.5 h-3.5" />}
                <span>Connect Drive Backup (Mock)</span>
              </button>
            ) : (
              <>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleManualBackup()}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-[12.5px] font-medium disabled:opacity-60"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CloudUpload className="w-3.5 h-3.5" />}
                  <span>{pendingRetry ? 'Retry mock backup' : 'Back up now (Mock)'}</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void refreshVersions(connectedSub)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-[12.5px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-surface-hover)] disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Refresh</span>
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDisconnectMock()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-[12.5px] font-medium text-[var(--text-secondary)] hover:text-rose-500 hover:bg-[var(--bg-surface-hover)] disabled:opacity-60"
                  style={{
                    backgroundColor: 'var(--bg-surface)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  <Unlink className="w-3.5 h-3.5" />
                  <span>Disconnect</span>
                </button>
              </>
            )}
          </div>
        </div>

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
    </div>
  );
};
