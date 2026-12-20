import { withGoogleConnectionLock } from '../googleWorkspaceClient';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Clock,
  CloudOff,
  CloudUpload,
  FileText,
  Loader2,
  RotateCcw,
  X,
} from 'lucide-react';
import { useApp } from '../../context/AppContext';
import {
  assertLeastPrivilegeDriveAuth,
  confirmDriveRestore,
  createDriveBackupVersion,
  listDriveBackups,
  prepareDriveRestorePreview,
} from './backupEngine';
import { DriveBackupError, GOOGLE_DRIVE_APPDATA_SPACE } from './types';
import type {
  DriveBackupErrorInfo,
  DriveBackupVersionSummary,
  DriveRestorePreview,
  DriveTransport,
} from './types';

import type { SerializedDriveBackup } from './serializer';

const useIsomorphicLayoutEffect = typeof window !== 'undefined' ? useLayoutEffect : useEffect;

function GoogleDriveIcon() {
  return (
    <svg viewBox="0 0 87.3 78" className="h-6 w-6 shrink-0" aria-hidden="true">
      <path
        fill="#0066DA"
        d="M6.6 66.85l3.85 6.65c.8 1.4 1.95 2.5 3.3 3.3l13.75-23.8H0c0 1.55.4 3.1 1.2 4.5l5.4 9.35z"
      />
      <path
        fill="#00AC47"
        d="M43.65 25L29.9 1.2c-1.35.8-2.5 1.9-3.3 3.3L1.2 48.5A9.06 9.06 0 0 0 0 53h27.5L43.65 25z"
      />
      <path
        fill="#EA4335"
        d="M73.55 76.8c1.35-.8 2.5-1.9 3.3-3.3l1.6-2.75 7.65-13.25c.8-1.4 1.2-2.95 1.2-4.5H59.8l5.85 11.5 7.9 12.3z"
      />
      <path
        fill="#00832D"
        d="M43.65 25L57.4 1.2C56.05.4 54.5 0 52.9 0H34.4c-1.6 0-3.15.45-4.5 1.2L43.65 25z"
      />
      <path
        fill="#2684FC"
        d="M59.8 53H27.5L13.75 76.8c1.35.8 2.9 1.2 4.5 1.2h50.8c1.6 0 3.15-.45 4.5-1.2L59.8 53z"
      />
      <path
        fill="#FFBA00"
        d="M73.4 26.5l-12.7-22c-.8-1.4-1.95-2.5-3.3-3.3L43.65 25 59.8 53h27.45c0-1.55-.4-3.1-1.2-4.5l-12.65-22z"
      />
    </svg>
  );
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function formatShortTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

interface ActionableDriveError {
  label: string;
  detail: string;
  isOffline: boolean;
}

function describeDriveError(
  error: DriveBackupErrorInfo,
  hasPendingRetry: boolean,
): ActionableDriveError {
  switch (error.code) {
    case 'offline':
      return {
        label: 'Offline',
        detail: hasPendingRetry
          ? 'Connection dropped before confirmation. Retry will send the original backup. Later edits stay in this workspace.'
          : 'You appear to be offline. Reconnect and try again.',
        isOffline: true,
      };
    case 'revoked':
      return {
        label: 'Reconnect needed',
        detail: 'Google access expired. Disconnect and reconnect above, then try again.',
        isOffline: false,
      };
    case 'wrong_account':
      return {
        label: 'Account mismatch',
        detail: 'Connected account does not match this backup. Disconnect and reconnect to continue.',
        isOffline: false,
      };
    case 'scope_violation':
    case 'space_violation':
      return {
        label: 'Permission needed',
        detail: 'Drive backup permission is incomplete. Disconnect and reconnect above, then try again.',
        isOffline: false,
      };
    case 'size_limit_exceeded':
      return {
        label: 'Backup too large',
        detail: error.message,
        isOffline: false,
      };
    case 'receipt_mismatch':
      return {
        label: 'Verification failed',
        detail: 'Backup verification did not match. Try backing up again.',
        isOffline: false,
      };
    case 'active_focus_blocked':
      return {
        label: 'Focus timer running',
        detail: 'Pause or finish your focus timer before restoring a backup.',
        isOffline: false,
      };
    case 'workspace_unavailable':
      return { label: 'Backup blocked', detail: error.message, isOffline: false };
    case 'stale_preview':
      return {
        label: 'Workspace changed',
        detail: 'Local data changed after the preview opened. Re-open preview before confirming restore.',
        isOffline: false,
      };
    case 'corrupt_json':
    case 'corrupt_payload':
    case 'checksum_mismatch':
    case 'unsupported_schema':
      return {
        label: 'Invalid backup',
        detail: 'This backup failed integrity checks and cannot be restored. No local data was changed.',
        isOffline: false,
      };
    case 'not_found':
      return {
        label: 'Backup not found',
        detail: 'The selected backup is no longer available. Refresh the backup list and try another version.',
        isOffline: false,
      };
    default:
      return {
        label: 'Backup failed',
        detail: 'Could not complete the Drive request. Try again.',
        isOffline: false,
      };
  }
}

interface DriveBackupSettingsCardProps {
  accountSub: string | null;
  transport: DriveTransport;
  onBusyChange: (busy: boolean) => void;
  disabledReason?: string | null;
  unavailableLabel?: string;
}

type DriveBusyKind = 'idle' | 'backup' | 'listing' | 'preview' | 'restore';

export function DriveBackupSettingsCard({
  accountSub,
  transport,
  onBusyChange,
  disabledReason,
  unavailableLabel,
}: DriveBackupSettingsCardProps) {
  const connectedSub = disabledReason ? null : accountSub;
  const {
    focusTimer,
    getBackupWorkspaceState,
    withGoogleWorkspaceSnapshot,
    restoreWorkspaceFromBackup,
    pushToast,
  } = useApp();

  const [versions, setVersions] = useState<DriveBackupVersionSummary[]>([]);
  const [lastVerifiedPayloadSha, setLastVerifiedPayloadSha] = useState<string | null>(null);
  const [pendingRetry, setPendingRetry] = useState<{
    accountSub: string;
    backup: SerializedDriveBackup;
  } | null>(null);
  const retryBackup = pendingRetry && pendingRetry.accountSub === connectedSub ? pendingRetry.backup : undefined;

  const [busyKind, setBusyKind] = useState<DriveBusyKind>('idle');
  const [errorInfo, setErrorInfo] = useState<DriveBackupErrorInfo | null>(null);
  const [browserOffline, setBrowserOffline] = useState(
    () => typeof navigator !== 'undefined' && navigator.onLine === false,
  );

  // Explicit Restore flow state (version selection -> preview -> separate confirmation; 0 writes until Confirm).
  const [restoreDialogOpen, setRestoreDialogOpen] = useState(false);
  const [selectedFileId, setSelectedFileId] = useState<string | null>(null);
  const [preview, setPreview] = useState<DriveRestorePreview | null>(null);
  const [ackUnsyncedOverwrite, setAckUnsyncedOverwrite] = useState(false);
  const [restoreModalError, setRestoreModalError] = useState<string | null>(null);
  const restoreDialogRef = useRef<HTMLDialogElement>(null);
  const restoreTriggerRef = useRef<HTMLButtonElement>(null);
  const selectCancelButtonRef = useRef<HTMLButtonElement>(null);
  const previewCancelButtonRef = useRef<HTMLButtonElement>(null);
  const dialogOpenRef = useRef(false);
  const shouldReturnFocusRef = useRef(false);
  const prevPreviewRef = useRef<DriveRestorePreview | null>(null);

  const isBusy = busyKind !== 'idle';
  const restoreBusy = busyKind === 'restore';

  // Cancellation-first focus when entering Preview, and safe focus restoration when returning to Step 1 or closing.
  useIsomorphicLayoutEffect(() => {
    const previousPreview = prevPreviewRef.current;
    prevPreviewRef.current = preview;

    if (restoreDialogOpen && preview) {
      previewCancelButtonRef.current?.focus();
      return;
    }

    if (restoreDialogOpen && !preview && previousPreview) {
      const checkedRadio = restoreDialogRef.current?.querySelector<HTMLInputElement>(
        'input[name="drive-backup-version"]:checked',
      );
      if (checkedRadio && !checkedRadio.disabled) {
        checkedRadio.focus();
      } else {
        selectCancelButtonRef.current?.focus();
      }
      return;
    }

    if (!restoreDialogOpen && !isBusy && shouldReturnFocusRef.current) {
      shouldReturnFocusRef.current = false;
      restoreTriggerRef.current?.focus();
    }
  }, [restoreDialogOpen, preview, isBusy]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleOnline = () => setBrowserOffline(false);
    const handleOffline = () => setBrowserOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  const refreshVersions = useCallback(
    async (accountSub: string, options?: { forDialog?: boolean }) => {
      const listed = await listDriveBackups({ transport, expectedAccountSub: accountSub });
      if (listed.ok) {
        setVersions(listed.versions);
        setSelectedFileId((prev) => {
          if (prev && listed.versions.some((v) => v.driveFileId === prev)) return prev;
          return listed.versions[0]?.driveFileId ?? null;
        });
        setErrorInfo((prev) => (prev?.code === 'offline' ? null : prev));
        if (options?.forDialog) {
          setRestoreModalError(null);
        }
      } else if (options?.forDialog) {
        setRestoreModalError(describeDriveError(listed.error, false).detail);
      } else {
        setErrorInfo(listed.error);
      }
    },
    [transport],
  );

  // Strictly read-only version listing on connect so the card knows whether a backup exists. Zero writes.
  useEffect(() => {
    if (!connectedSub) return;
    let active = true;
    setBusyKind('listing');
    void listDriveBackups({ transport, expectedAccountSub: connectedSub }).then((listed) => {
      if (!active) return;
      if (listed.ok) {
        setVersions(listed.versions);
        setSelectedFileId(listed.versions[0]?.driveFileId ?? null);
      } else {
        setErrorInfo(listed.error);
      }
      setBusyKind('idle');
    });
    return () => {
      active = false;
    };
  }, [connectedSub, transport]);

  const handleManualBackup = async () => {
    if (!connectedSub || isBusy) return;
    setBusyKind('backup');
    onBusyChange(true);
    setErrorInfo(null);
    try {
      const result = await withGoogleWorkspaceSnapshot(snapshot => createDriveBackupVersion({
        transport,
        workspace: snapshot,
        expectedAccountSub: connectedSub,
        retryPrepared: retryBackup,
      }));
      if (result.ok) {
        setPendingRetry(null);
        setLastVerifiedPayloadSha(result.payloadSha256);
        await refreshVersions(connectedSub);
        pushToast('Backup saved');
      } else {
        setErrorInfo(result.error);
        setPendingRetry(result.retryPrepared ? { accountSub: connectedSub, backup: result.retryPrepared } : null);
      }
    } catch (error) {
      setErrorInfo({
        code: 'workspace_unavailable',
        message: error instanceof Error ? error.message : 'The saved workspace could not be verified.',
        occurredAt: new Date().toISOString(),
        retryable: false,
      });
    } finally {
      setBusyKind('idle');
      onBusyChange(false);
    }
  };

  const handleOpenRestoreFlow = async () => {
    if (!connectedSub || isBusy) return;
    dialogOpenRef.current = true;
    shouldReturnFocusRef.current = false;
    setPreview(null);
    setAckUnsyncedOverwrite(false);
    setRestoreModalError(null);
    setRestoreDialogOpen(true);
    restoreDialogRef.current?.showModal();

    setBusyKind('listing');
    onBusyChange(true);
    try {
      await refreshVersions(connectedSub, { forDialog: true });
    } finally {
      setBusyKind('idle');
      onBusyChange(false);
    }
  };

  const handlePrepareSelectedPreview = async () => {
    if (!connectedSub || !selectedFileId || isBusy) return;
    setBusyKind('preview');
    onBusyChange(true);
    setRestoreModalError(null);
    setAckUnsyncedOverwrite(false);
    try {
      const { snapshot, revision } = getBackupWorkspaceState();
      const res = await prepareDriveRestorePreview({
        transport,
        driveFileId: selectedFileId,
        expectedAccountSub: connectedSub,
        currentWorkspace: snapshot,
        currentRevision: revision,
        activeFocusRunning: focusTimer.running,
        lastVerifiedBackupPayloadSha256: lastVerifiedPayloadSha,
      });
      if (res.ok) {
        setPreview(res.preview);
      } else {
        setRestoreModalError(describeDriveError(res.error, false).detail);
      }
    } finally {
      setBusyKind('idle');
      onBusyChange(false);
    }
  };

  const handleBackToVersionList = () => {
    if (restoreBusy) return;
    setPreview(null);
    setAckUnsyncedOverwrite(false);
    setRestoreModalError(null);
  };

  const handleCancelRestoreFlow = () => {
    if (restoreBusy || !dialogOpenRef.current) return;
    dialogOpenRef.current = false;
    const hadPreview = preview !== null;
    shouldReturnFocusRef.current = true;
    if (restoreDialogRef.current?.open) {
      restoreDialogRef.current.close();
    }
    setRestoreDialogOpen(false);
    setPreview(null);
    setAckUnsyncedOverwrite(false);
    setRestoreModalError(null);
    if (!isBusy) {
      shouldReturnFocusRef.current = false;
      restoreTriggerRef.current?.focus();
    }
    if (hadPreview) {
      pushToast('Restore cancelled — no local changes made');
    }
  };

  const handleConfirmRestore = async () => {
    if (!preview || !connectedSub || isBusy) return;
    setBusyKind('restore');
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
        applyAtomicRestore: (payload, guard) => transport.mode === 'server'
          ? withGoogleConnectionLock(() => restoreWorkspaceFromBackup(payload, guard, async () => {
              const auth = assertLeastPrivilegeDriveAuth(await transport.getAuthContext(), preview.capturedAccountSub);
              const versions = await transport.listVersions({
                accountSub: auth.accountSub,
                space: GOOGLE_DRIVE_APPDATA_SPACE,
              });
              if (!versions.some(version =>
                version.driveFileId === preview.driveFileId &&
                version.backupId === preview.backupId &&
                version.payloadSha256 === preview.envelope.payloadSha256
              )) {
                throw new DriveBackupError(
                  'not_found', 'The backup is no longer available in this workspace. Open the restore list again.',
                );
              }
            }))
          : restoreWorkspaceFromBackup(payload, guard),
      });
      if (result.ok) {
        dialogOpenRef.current = false;
        shouldReturnFocusRef.current = true;
        if (restoreDialogRef.current?.open) {
          restoreDialogRef.current.close();
        }
        setRestoreDialogOpen(false);
        setPreview(null);
        setAckUnsyncedOverwrite(false);
        setLastVerifiedPayloadSha(preview.envelope.payloadSha256);
        setErrorInfo(null);
        pushToast('Workspace restored from backup');
      } else {
        setRestoreModalError(describeDriveError(result.error, false).detail);
      }
    } finally {
      setBusyKind('idle');
      onBusyChange(false);
    }
  };

  const latestVersion = versions[0] ?? null;
  const errorDisplay = connectedSub && errorInfo ? describeDriveError(errorInfo, Boolean(retryBackup)) : null;
  const showOffline = Boolean(connectedSub) && !isBusy && (browserOffline || errorDisplay?.isOffline);
  const showFailure = Boolean(connectedSub) && !isBusy && Boolean(errorDisplay) && !showOffline;

  const confirmDisabled =
    isBusy ||
    !connectedSub ||
    !preview ||
    focusTimer.running ||
    (preview.hasUnsyncedLocalChanges && !ackUnsyncedOverwrite);

  return (
    <section
      aria-label="Google Drive Backup"
      className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] px-4 py-3.5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex min-w-0 items-center gap-3.5">
          <span
            aria-hidden="true"
            className="grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)]"
          >
            <GoogleDriveIcon />
          </span>

          <div className="min-w-0">
            <h4 className="font-display text-[15px] font-semibold leading-snug text-[var(--text-primary)] truncate">
              Google Drive
            </h4>
            <p
              role="status"
              className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[12.5px] text-[var(--text-muted)]"
            >
              <span>Workspace backup</span>
              <span aria-hidden="true">·</span>
              {disabledReason ? (
                <span>{unavailableLabel ?? 'Disabled'}</span>
              ) : !connectedSub ? (
                <span>Not connected</span>
              ) : busyKind === 'backup' ? (
                <span className="inline-flex items-center gap-1 font-medium text-[var(--text-secondary)]">
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
                  <span>Backing up…</span>
                </span>
              ) : busyKind === 'restore' ? (
                <span className="inline-flex items-center gap-1 font-medium text-[var(--text-secondary)]">
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
                  <span>Restoring…</span>
                </span>
              ) : busyKind === 'listing' && !restoreDialogOpen ? (
                <span className="inline-flex items-center gap-1 text-[var(--text-muted)]">
                  <Loader2 className="h-3 w-3 shrink-0 animate-spin" aria-hidden="true" />
                  <span>Checking backups…</span>
                </span>
              ) : showOffline ? (
                <span className="font-medium text-amber-700 dark:text-amber-400">Offline</span>
              ) : showFailure && errorDisplay ? (
                <span className="font-medium text-rose-700 dark:text-rose-400">{errorDisplay.label}</span>
              ) : latestVersion ? (
                <span className="font-medium text-emerald-700 dark:text-emerald-400">Backed up</span>
              ) : (
                <span className="text-[var(--text-secondary)]">No backup yet</span>
              )}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0 sm:justify-end">
          <button
            ref={restoreTriggerRef}
            type="button"
            disabled={!connectedSub || isBusy}
            onClick={() => void handleOpenRestoreFlow()}
            className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-full border border-[var(--border-strong)] bg-[var(--bg-surface)] px-4 py-1.5 text-[12.5px] font-medium whitespace-nowrap text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
          >
            <RotateCcw className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            <span>Restore</span>
          </button>

          <button
            type="button"
            disabled={!connectedSub || isBusy}
            onClick={() => void handleManualBackup()}
            className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-full px-4 py-1.5 text-[12.5px] font-semibold whitespace-nowrap transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
            style={{ backgroundColor: 'var(--text-primary)', color: 'var(--bg-surface)' }}
          >
            {busyKind === 'backup' ? (
              <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
            ) : (
              <CloudUpload className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>
              {busyKind === 'backup'
                ? 'Backing up…'
                : retryBackup
                  ? 'Retry backup'
                  : 'Back up'}
            </span>
          </button>
        </div>
      </div>

      {showOffline && (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-xl bg-amber-500/10 px-3 py-2 text-[12px] text-amber-800 dark:text-amber-300"
          style={{ border: '1px solid rgba(217, 119, 6, 0.28)' }}
        >
          <CloudOff className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">
            {errorDisplay?.detail ?? 'You are offline. Reconnect and try again.'}
          </span>
        </div>
      )}

      {showFailure && errorDisplay && (
        <div
          role="alert"
          className="mt-3 flex items-start gap-2 rounded-xl bg-rose-500/10 px-3 py-2 text-[12px] text-rose-700 dark:text-rose-400"
          style={{ border: '1px solid rgba(225, 29, 72, 0.28)' }}
        >
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{errorDisplay.detail}</span>
        </div>
      )}

      {/* Explicit Restore Dialog: Step 1 (Select Version) -> Step 2 (Preview & Separate Confirmation) */}
      <dialog
        ref={restoreDialogRef}
        aria-labelledby="drive-restore-dialog-title"
        onCancel={(event) => {
          event.preventDefault();
          if (!restoreBusy) {
            handleCancelRestoreFlow();
          }
        }}
        onClose={() => {
          if (restoreDialogOpen && !restoreBusy) {
            handleCancelRestoreFlow();
          }
        }}
        className="m-auto max-h-[calc(100dvh-2rem)] w-[min(520px,calc(100vw-2rem))] overflow-y-auto rounded-xl p-0 bg-[var(--bg-elevated)] text-[var(--text-primary)] backdrop:bg-black/60 shadow-xl"
        style={{ border: '1px solid var(--border-subtle)' }}
      >
        {/* Dialog Header */}
        <div
          className="flex items-center justify-between gap-3 px-5 py-4"
          style={{ borderBottom: '1px solid var(--border-subtle)' }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <RotateCcw className="h-4 w-4 shrink-0" style={{ color: 'var(--accent)' }} aria-hidden="true" />
            <h3 id="drive-restore-dialog-title" className="font-display text-[15px] font-semibold truncate">
              {preview ? 'Preview Restore' : 'Restore Backup'}
            </h3>
          </div>
          <button
            type="button"
            aria-label="Close restore dialog"
            disabled={restoreBusy}
            onClick={handleCancelRestoreFlow}
            className="shrink-0 rounded-lg p-1.5 text-[var(--text-muted)] transition-colors hover:bg-[var(--bg-surface-hover)] hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:opacity-45"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Step 1: Version Selection & Essential Backup Details */}
        {!preview ? (
          <div key="restore-step-select">
            <div className="p-5 space-y-3.5 text-[12.5px]">
              <p className="text-[var(--text-muted)]">
                Choose a backup version to preview. Nothing on this device changes until you confirm restore.
              </p>

              {busyKind === 'listing' ? (
                <div className="flex items-center gap-2 py-6 text-[var(--text-muted)]">
                  <Loader2 className="h-4 w-4 shrink-0 animate-spin" aria-hidden="true" />
                  <span>Loading available backups…</span>
                </div>
              ) : versions.length === 0 ? (
                <div
                  className="rounded-lg px-3.5 py-4 text-[12.5px] text-[var(--text-muted)]"
                  style={{
                    backgroundColor: 'var(--bg-surface-subtle)',
                    border: '1px solid var(--border-subtle)',
                  }}
                >
                  No backups saved yet. Use &ldquo;Back up&rdquo; to save a version first.
                </div>
              ) : (
                <fieldset className="space-y-2">
                  <legend className="sr-only">Available backup versions</legend>
                  <div className="max-h-64 overflow-y-auto divide-y divide-[var(--border-subtle)] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)]">
                    {versions.map((ver, index) => {
                      const selected = selectedFileId === ver.driveFileId;
                      return (
                        <label
                          key={ver.driveFileId}
                          className="flex cursor-pointer items-start gap-3 px-3.5 py-3 transition-colors hover:bg-[var(--bg-surface-hover)]"
                          style={{
                            backgroundColor: selected ? 'var(--bg-surface-subtle)' : undefined,
                          }}
                        >
                          <input
                            type="radio"
                            name="drive-backup-version"
                            value={ver.driveFileId}
                            checked={selected}
                            disabled={busyKind === 'preview'}
                            onChange={() => setSelectedFileId(ver.driveFileId)}
                            className="mt-0.5 h-4 w-4 shrink-0 accent-[var(--accent)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                          />
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5">
                              <span className="font-medium text-[var(--text-primary)]">
                                {formatShortTimestamp(ver.createdAt)}
                                {index === 0 && (
                                  <span className="ml-2 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                                    Latest
                                  </span>
                                )}
                              </span>
                              <span className="font-mono-num text-[11.5px] text-[var(--text-muted)]">
                                {formatBytes(ver.byteLength)}
                              </span>
                            </div>
                            {ver.stats && (
                              <div className="mt-0.5 font-mono-num text-[11.5px] text-[var(--text-secondary)]">
                                {ver.stats.subjects} subjects · {ver.stats.notes} notes
                                {ver.stats.pdfNotes > 0
                                  ? ` (${ver.stats.pdfNotes} PDFs, ${formatBytes(ver.stats.pdfTotalBytes)})`
                                  : ''}
                                {' · '}
                                {ver.stats.tasks} tasks
                              </div>
                            )}
                            <div className="mt-0.5 font-mono-num text-[11px] text-[var(--text-muted)] truncate">
                              {ver.backupId}
                            </div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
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

            <div
              className="flex flex-wrap items-center justify-end gap-2.5 px-5 py-3.5"
              style={{ borderTop: '1px solid var(--border-subtle)' }}
            >
              <button
                key="select-cancel-btn"
                ref={selectCancelButtonRef}
                type="button"
                disabled={busyKind === 'preview'}
                onClick={handleCancelRestoreFlow}
                className="min-h-[36px] rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium whitespace-nowrap text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                style={{
                  backgroundColor: 'var(--bg-surface-subtle)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                Cancel
              </button>
              {versions.length > 0 && (
                <button
                  key="preview-restore-btn"
                  type="button"
                  disabled={!selectedFileId || isBusy}
                  onKeyDown={(event) => {
                    if (event.repeat && (event.key === 'Enter' || event.key === ' ')) {
                      event.preventDefault();
                    }
                  }}
                  onClick={() => void handlePrepareSelectedPreview()}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[12.5px] font-semibold whitespace-nowrap transition-opacity hover:opacity-95 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:cursor-not-allowed disabled:opacity-45"
                  style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-fg)' }}
                >
                  {busyKind === 'preview' && (
                    <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" aria-hidden="true" />
                  )}
                  <span>{busyKind === 'preview' ? 'Loading preview…' : 'Preview restore'}</span>
                </button>
              )}
            </div>
          </div>
        ) : (
          /* Step 2: Restore Preview & Separate Confirmation (Zero local writes on Cancel) */
          <div key="restore-step-preview">
            <div className="p-5 space-y-3.5 text-[12.5px]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  disabled={restoreBusy}
                  onClick={handleBackToVersionList}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:opacity-45"
                >
                  <ArrowLeft className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>Choose another version</span>
                </button>
                <span className="text-[11.5px] text-[var(--text-muted)]">
                  No local changes yet
                </span>
              </div>

              <div className="text-[12px] text-[var(--text-muted)] break-words">
                <span className="font-medium text-[var(--text-primary)]">
                  {formatShortTimestamp(preview.createdAt)}
                </span>
                {' · '}
                <span className="font-mono-num">{formatBytes(preview.byteLength)}</span>
                {' · '}
                <span>Integrity verified</span>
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

              <p className="text-[11.5px] leading-relaxed text-[var(--text-muted)]">
                Local PDFs in this backup will be restored. Credentials, saved Pip memory, chats, and recovery logs stay local.
              </p>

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
                      Replace my current local workspace with this backup. Your prior local workspace is kept as a one-step rollback copy.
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

            <div
              className="flex flex-wrap items-center justify-end gap-2.5 px-5 py-3.5"
              style={{ borderTop: '1px solid var(--border-subtle)' }}
            >
              <button
                key="preview-cancel-btn"
                ref={previewCancelButtonRef}
                type="button"
                disabled={restoreBusy}
                onClick={handleCancelRestoreFlow}
                className="min-h-[36px] rounded-lg px-3.5 py-1.5 text-[12.5px] font-medium whitespace-nowrap text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
                style={{
                  backgroundColor: 'var(--bg-surface-subtle)',
                  border: '1px solid var(--border-subtle)',
                }}
              >
                Cancel
              </button>
              <button
                key="confirm-restore-btn"
                type="button"
                disabled={confirmDisabled}
                onKeyDown={(event) => {
                  if (event.repeat && (event.key === 'Enter' || event.key === ' ')) {
                    event.preventDefault();
                  }
                }}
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
          </div>
        )}
      </dialog>
    </section>
  );
}
