import {hasOverlaySession} from '../utils/focusOverlay';
import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useApp } from '../context/AppContext';
import { isTauri } from '../desktop/storage';
import {
  APP_VERSION,
  buildUpdateNotificationId,
  isAllowedGitHubUrl,
  isNewerVersion,
  nextUpdateBackoffMs,
} from './updateLogic';

export type UpdateStatus =
  | 'idle'
  | 'checking'
  | 'up_to_date'
  | 'available'
  | 'downloading'
  | 'ready'
  | 'installing'
  | 'error';

export interface AvailableUpdateInfo {
  version: string;
  currentVersion: string;
  body: string;
  date?: string;
  sizeBytes: number | null;
}

interface NativeUpdateCheckResult {
  available: boolean;
  current_version: string;
  version?: string;
  body?: string;
  date?: string;
  size_bytes?: number | null;
}

interface NativeDownloadProgressPayload {
  downloaded: number;
  total: number | null;
  speed_bps: number;
}

export interface UpdateContextValue {
  currentVersion: string;
  status: UpdateStatus;
  availableUpdate: AvailableUpdateInfo | null;
  lastCheckedAt: number | null;
  downloadedBytes: number;
  totalBytes: number | null;
  speedBps: number;
  progressPct: number;
  errorMessage: string | null;
  preUpdateBackupPath: string | null;
  whatsNewOpen: boolean;
  dismissWhatsNew: () => void;
  openWhatsNew: () => void;
  checkForUpdates: (manual?: boolean) => Promise<void>;
  downloadUpdate: () => Promise<void>;
  deferUpdate: () => void;
  restartAndInstallUpdate: () => Promise<void>;
  openExternalGitHubUrl: (url: string) => Promise<void>;
}

const UpdateContext = createContext<UpdateContextValue | null>(null);

export const UpdateProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { focusTimer, saveWorkspace, preferences, updatePreferences, addPipNotification, pushToast } = useApp();
  const [status, setStatus] = useState<UpdateStatus>('idle');
  const [availableUpdate, setAvailableUpdate] = useState<AvailableUpdateInfo | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<number | null>(null);
  const [downloadedBytes, setDownloadedBytes] = useState(0);
  const [totalBytes, setTotalBytes] = useState<number | null>(null);
  const [speedBps, setSpeedBps] = useState(0);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [preUpdateBackupPath, setPreUpdateBackupPath] = useState<string | null>(null);
  const [whatsNewOpen, setWhatsNewOpen] = useState(false);

  const currentStatus = useRef(status);
  currentStatus.current = status;
  const failuresRef = useRef(0);
  const checkingRef = useRef(false);
  const notifiedVersionsRef = useRef<Set<string>>(new Set());

  // One-time What's New modal after an upgrade
  useEffect(() => {
    const seen = preferences.lastSeenReleaseVersion;
    if (seen && isNewerVersion(APP_VERSION, seen)) {
      setWhatsNewOpen(true);
    } else if (!seen) {
      updatePreferences({ lastSeenReleaseVersion: APP_VERSION });
    }
  }, [preferences.lastSeenReleaseVersion, updatePreferences]);

  const dismissWhatsNew = useCallback(() => {
    setWhatsNewOpen(false);
    updatePreferences({ lastSeenReleaseVersion: APP_VERSION });
  }, [updatePreferences]);

  const openWhatsNew = useCallback(() => {
    setWhatsNewOpen(true);
  }, []);

  // Listen for streaming download progress events from Rust updater
  useEffect(() => {
    if (!isTauri()) return;
    let unlisten: (() => void) | undefined;
    let cancelled = false;
    void import('@tauri-apps/api/event').then(async ({ listen }) => {
      const fn = await listen<NativeDownloadProgressPayload>('update-download-progress', (event) => {
        const p = event.payload;
        if (!p) return;
        setDownloadedBytes(p.downloaded);
        if (p.total && p.total > 0) setTotalBytes(p.total);
        setSpeedBps(p.speed_bps);
      });
      if (cancelled) fn();
      else unlisten = fn;
    });
    return () => {
      cancelled = true;
      unlisten?.();
    };
  }, []);

  const checkForUpdates = useCallback(
    async (manual = false) => {
      if (checkingRef.current || ['ready','downloading','installing'].includes(currentStatus.current)) return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        if (manual) {
          setErrorMessage('You are offline. StudyFlow will check again when back online.');
          setStatus('error');
        }
        return;
      }

      checkingRef.current = true;
      setStatus('checking');
      setErrorMessage(null);

      try {
        if (!isTauri()) {
          setLastCheckedAt(Date.now());
          setStatus('up_to_date');
          if (manual) pushToast(`StudyFlow v${APP_VERSION} is up to date.`);
          return;
        }

        const { invoke } = await import('@tauri-apps/api/core');
        const res = await invoke<NativeUpdateCheckResult>('check_for_app_update');
        setLastCheckedAt(Date.now());
        failuresRef.current = 0;

        if (res.available && res.version && isNewerVersion(res.version, res.current_version || APP_VERSION)) {
          const info: AvailableUpdateInfo = {
            version: res.version,
            currentVersion: res.current_version || APP_VERSION,
            body: res.body || '',
            date: res.date,
            sizeBytes: res.size_bytes ?? null,
          };
          setAvailableUpdate(info);
          if (info.sizeBytes) setTotalBytes(info.sizeBytes);
          setStatus('available');

          // Deduplicated notification per release version
          if (!notifiedVersionsRef.current.has(info.version)) {
            notifiedVersionsRef.current.add(info.version);
            addPipNotification({
              id: buildUpdateNotificationId(info.version),
              title: `StudyFlow v${info.version} is available`,
              detail: 'Open Settings → Updates & About to download and install the signed update.',
              time: 'Just now',
              read: false,
              route: 'settings',
            });
          }
        } else {
          setAvailableUpdate(null);
          setStatus('up_to_date');
          if (manual) pushToast(`StudyFlow v${APP_VERSION} is up to date.`);
        }
      } catch (error) {
        failuresRef.current += 1;
        const msg = error instanceof Error ? error.message : String(error);
        if (manual) {
          setErrorMessage(msg);
          setStatus('error');
        } else {
          // Silent on background check so offline desktop usage is never disrupted
          setStatus((prev) => (prev === 'checking' ? 'idle' : prev));
        }
      } finally {
        checkingRef.current = false;
      }
    },
    [addPipNotification, pushToast],
  );

  // Delayed nonblocking startup check + periodic background check with exponential backoff
  useEffect(() => {
    if (!isTauri() || preferences.autoCheckUpdates === false) return;
    let timerId: number | undefined;
    let cancelled = false;

    const scheduleNext = (delayMs: number) => {
      if (cancelled) return;
      timerId = window.setTimeout(async () => {
        await checkForUpdates(false);
        const nextDelay =
          failuresRef.current > 0
            ? nextUpdateBackoffMs(failuresRef.current)
            : 6 * 60 * 60 * 1000;
        scheduleNext(nextDelay);
      }, delayMs);
    };

    scheduleNext(6000);
    return () => {
      cancelled = true;
      if (timerId !== undefined) window.clearTimeout(timerId);
    };
  }, [preferences.autoCheckUpdates, checkForUpdates]);

  const downloadUpdate = useCallback(async () => {
    if (!isTauri() || !availableUpdate) return;
    setStatus('downloading');
    setDownloadedBytes(0);
    setSpeedBps(0);
    setErrorMessage(null);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('download_app_update');
      setStatus('ready');
      pushToast(`StudyFlow v${availableUpdate.version} verified and ready to install.`);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
      setStatus('error');
    }
  }, [availableUpdate, pushToast]);

  const deferUpdate = useCallback(() => {
    pushToast('Update deferred — you can install anytime from Settings → Updates & About.');
  }, [pushToast]);

  const restartAndInstallUpdate = useCallback(async () => {
    if (!isTauri() || !availableUpdate) return;
    if (hasOverlaySession(focusTimer)) {
      pushToast('Finish your focus session before restarting.');
      return;
    }
    setStatus('installing');
    setErrorMessage(null);
    try {
      // 1. Flush any pending frontend workspace/note/assistant writes
      const host = (window as unknown as { offlineHost?: { flush?: () => Promise<void>; workspace: { writer: {getRevision():number; hasPending():boolean} } } }).offlineHost;
      await saveWorkspace();
      if (host?.flush) {
        await host.flush();
      }
      // 2. Checkpoint SQLite WAL and create a verified pre-update backup in Rust
      const { invoke } = await import('@tauri-apps/api/core');
      const writer = host?.workspace.writer;
      const revision = writer?.getRevision();
      const backupPath = await invoke<string>('prepare_for_update_install', {
        targetVersion: availableUpdate.version, revision,
      });
      if (writer && (writer.hasPending() || writer.getRevision() !== revision))
        throw new Error('Workspace changed while backing up. Retry the update.');
      setPreUpdateBackupPath(backupPath);
      // 3. Install verified package and relaunch
      await invoke('install_and_relaunch_update');
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : String(error));
      setStatus('error');
    }
  }, [availableUpdate, focusTimer, pushToast, saveWorkspace]);

  const openExternalGitHubUrl = useCallback(
    async (url: string) => {
      if (!isAllowedGitHubUrl(url)) {
        pushToast('Blocked non-GitHub URL.');
        return;
      }
      if (isTauri()) {
        try {
          const { invoke } = await import('@tauri-apps/api/core');
          await invoke('open_external_url', { url });
          return;
        } catch {
          // fall through to window.open
        }
      }
      window.open(url, '_blank', 'noopener,noreferrer');
    },
    [pushToast],
  );

  const progressPct =
    totalBytes && totalBytes > 0
      ? Math.min(100, Math.round((downloadedBytes / totalBytes) * 100))
      : status === 'ready'
        ? 100
        : 0;

  return (
    <UpdateContext.Provider
      value={{
        currentVersion: APP_VERSION,
        status,
        availableUpdate,
        lastCheckedAt,
        downloadedBytes,
        totalBytes,
        speedBps,
        progressPct,
        errorMessage,
        preUpdateBackupPath,
        whatsNewOpen,
        dismissWhatsNew,
        openWhatsNew,
        checkForUpdates,
        downloadUpdate,
        deferUpdate,
        restartAndInstallUpdate,
        openExternalGitHubUrl,
      }}
    >
      {children}
    </UpdateContext.Provider>
  );
};

export function useUpdate(): UpdateContextValue {
  const ctx = useContext(UpdateContext);
  if (!ctx) {
    return {
      currentVersion: APP_VERSION,
      status: 'idle',
      availableUpdate: null,
      lastCheckedAt: null,
      downloadedBytes: 0,
      totalBytes: null,
      speedBps: 0,
      progressPct: 0,
      errorMessage: null,
      preUpdateBackupPath: null,
      whatsNewOpen: false,
      dismissWhatsNew: () => {},
      openWhatsNew: () => {},
      checkForUpdates: async () => {},
      downloadUpdate: async () => {},
      deferUpdate: () => {},
      restartAndInstallUpdate: async () => {},
      openExternalGitHubUrl: async () => {},
    };
  }
  return ctx;
}
