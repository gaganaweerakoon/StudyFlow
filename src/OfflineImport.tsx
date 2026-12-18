import React, { useEffect, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { DatabaseImportModal } from './desktop/DatabaseImportModal';
import { countWorkspaceItems, stripCloudIntegrations, validateWorkspaceStructure } from './desktop/databaseImport';
import { useApp, type WorkspaceSnapshot } from './context/AppContext';
import { hasOverlaySession } from './utils/focusOverlay';

declare global {
  interface Window {
    offlineHost?: Awaited<ReturnType<typeof import('./desktop/workspaceHost').openDesktopWorkspace>>;
  }
}

const host = () => window.offlineHost;
type Info = { path: string; times: (number | null)[]; error?: string };

let latest: ReturnType<typeof useApp> | undefined;
let lastRevision = -1;
let pending: Promise<void> | undefined;
let message = '';
let failure = '';
let requested = false;

const notify = () => window.dispatchEvent(new Event('backup-status'));

function backup(force = false) {
  requested = true;
  if (pending) return pending;
  pending = (async () => {
    while (requested && latest) {
      requested = false;
      const currentHost = host();
      if (!currentHost) break;
      const writer = currentHost.workspace.writer;
      await latest.saveWorkspace();
      await currentHost.flush();
      const revision = writer.getRevision();
      if (!force && revision === lastRevision) continue;
      message = 'Verifying backup…';
      failure = '';
      notify();
      try {
        await invoke('offline_copy', { revision, action: 'backup' });
      } catch (error) {
        if (writer.getRevision() === revision && !writer.hasPending()) throw error;
        requested = true;
        continue;
      }
      lastRevision = revision;
      message = 'Backup verified';
      force = false;
    }
  })()
    .catch((e) => {
      message = '';
      failure = String(e);
      throw e;
    })
    .finally(() => {
      pending = undefined;
      notify();
    });
  return pending;
}

export async function backupOnExit() {
  if (latest?.preferences.localBackupAuto !== false) await backup();
  else await pending;
}

export function BackupSchedule() {
  const app = useApp();
  latest = app;
  const [, redraw] = useState(0);
  useEffect(() => {
    const refresh = () => redraw((n) => n + 1);
    window.addEventListener('backup-status', refresh);
    return () => window.removeEventListener('backup-status', refresh);
  }, []);
  const enabled = app.preferences.localBackupAuto !== false;
  useEffect(() => {
    if (!enabled) return;
    const tick = () => void backup().catch(() => {});
    const interval = window.setInterval(tick, 15 * 60 * 1000);
    return () => window.clearInterval(interval);
  }, [enabled]);
  useEffect(() => {
    if (!enabled) return;
    // Let an exact history write release its replacement fence before flushing.
    const timer = window.setTimeout(() => void backup().catch(() => {}), 100);
    return () => window.clearTimeout(timer);
  }, [enabled, app.focusHistory]);
  return failure ? (
    <div role="alert" className="fixed bottom-3 left-3 z-[100] bg-rose-950 text-white p-3 rounded-lg">
      Backup failed. {failure}{' '}
      <button className="underline" onClick={() => void backup(true).catch(() => {})}>
        Retry
      </button>
    </div>
  ) : null;
}

export function OfflineImport() {
  const app = useApp();
  const [info, setInfo] = useState<Info>();
  const [slot, setSlot] = useState(0);
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [, refresh] = useState(0);
  useEffect(() => {
    const load = () => {
      refresh((n) => n + 1);
      invoke<Info>('backup_info', { openFolder: false }).then(setInfo).catch((e) => setError(String(e)));
    };
    load();
    window.addEventListener('backup-status', load);
    return () => window.removeEventListener('backup-status', load);
  }, []);

  const currentHost = host();
  const writer = currentHost?.workspace.writer;
  let baseline = -1;
  const adapter = {
    flush: async () => {
      await pending;
      if (!currentHost || !writer) {
        throw new Error('Desktop workspace host is unavailable.');
      }
      if (
        !latest ||
        hasOverlaySession(latest.focusTimer) ||
        latest.focusTimer.pausedFocus ||
        latest.focusTimer.completionModalOpen ||
        latest.focusTimer.elapsedSeconds
      ) {
        throw new Error('Finish or discard your focus session before replacing the workspace.');
      }
      await latest.saveWorkspace();
      await currentHost.flush();
      baseline = writer.getRevision();
      if (baseline < 1) throw new Error('Save your workspace before restoring.');
    },
    getRevision: () => writer?.getRevision() ?? 0,
    hasPending: () => writer?.hasPending() ?? false,
    isBusy: () => writer?.isBusy() ?? false,
    saveExact: (data: WorkspaceSnapshot) => app.commitImportedWorkspace(data, baseline),
    inspect: () => writer?.inspect() ?? Promise.resolve(null),
    fence: (reason: string) => writer?.fence?.(reason),
    isFenced: () => writer?.isFenced?.() ?? false,
  };

  const props = (action: string) => ({
    currentWorkspace: {
      subjects: app.subjects,
      sessions: app.sessions,
      tasks: app.tasks,
      goals: app.goals,
      notes: app.notes,
      flashcards: app.flashcards,
      exams: app.exams,
      focusHistory: app.focusHistory,
    },
    host: adapter,
    createRollbackBackup: (revision: number) => invoke<string>('offline_copy', { revision, action }),
  });

  const button = 'px-3 py-2 rounded-lg border text-xs font-semibold';
  const date = (time: number) => new Date(time).toLocaleString();

  return (
    <div className="space-y-3 text-sm">
      <code className="block break-all select-text">{info?.path}</code>
      <p role="status">
        {message}{' '}
        {info?.times[0] && !info.error
          ? ' · Last verified backup ' + date(info.times[0])
          : 'No verified backup yet'}
      </p>
      {(failure || error || info?.error) && (
        <p role="alert">
          {failure || error || info?.error} · Check free space and folder permissions, then retry Back up now.
        </p>
      )}
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={app.preferences.localBackupAuto !== false}
          onChange={(e) => app.updatePreferences({ localBackupAuto: e.target.checked })}
        />
        Automatically back up changes every 15 minutes, after study records change and on exit
      </label>
      <div className="flex gap-2 flex-wrap">
        <button
          className={button}
          onClick={() => {
            setError('');
            void backup(true).catch(() => {});
          }}
        >
          Back up now
        </button>
        <button
          className={button}
          onClick={() => invoke('backup_info', { openFolder: true }).catch((e) => setError(String(e)))}
        >
          Open backup folder
        </button>
        <button className={button} aria-expanded={show} onClick={() => setShow(!show)}>
          Restore backup
        </button>
        <DatabaseImportModal {...props('import')} buttonLabel="Import SQLite Database" />
      </div>
      {show && (
        <div className="flex gap-2 flex-wrap">
          <select
            className={button}
            aria-label="Backup to restore"
            value={slot}
            onChange={(e) => setSlot(Number(e.target.value))}
          >
            {info?.times.map((time, i) =>
              time ? (
                <option key={i} value={i}>
                  {i ? 'History ' + i : 'Latest'} · {date(time)}
                </option>
              ) : null,
            )}
            <option value={-1}>Existing SQLite file</option>
          </select>
          <DatabaseImportModal
            key={slot}
            {...props('restore')}
            buttonLabel={slot < 0 ? 'Choose SQLite file' : 'Preview backup'}
            readManaged={
              slot < 0
                ? undefined
                : async () => {
                    const copy = await invoke<{ workspace: unknown; modified: number; name: string }>(
                      'backup_info',
                      { index: slot, openFolder: false },
                    );
                    const workspace = validateWorkspaceStructure(copy.workspace);
                    const strippedCloudFields = stripCloudIntegrations(workspace);
                    return {
                      workspace,
                      counts: countWorkspaceItems(workspace),
                      format: 'studyflow-v2',
                      integrityStatus: 'ok',
                      fileName: copy.name + ' · ' + date(copy.modified),
                      fileSizeBytes: 0,
                      mergedSleepPairs: 0,
                      strippedCloudFields,
                    };
                  }
            }
          />
        </div>
      )}
    </div>
  );
}
