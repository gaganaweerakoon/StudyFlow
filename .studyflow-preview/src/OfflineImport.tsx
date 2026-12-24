import React, { useEffect, useState } from 'react';
import { Database, Download, FolderOpen, History, ShieldCheck } from 'lucide-react';
import { createSqliteExport } from './desktop/databaseExport';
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
type Info = { times: (number | null)[]; error?: string };

let latest: ReturnType<typeof useApp> | undefined;
let lastRevision = -1;
let pending: Promise<void> | undefined;
let message = '';
let failure = '';
let requested = false;

const notify = () => window.dispatchEvent(new Event('backup-status'));

function backup(force = false) {
  const automatic = !force;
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
      if (automatic) window.dispatchEvent(new Event('studyflow-recovery-error'));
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
      Backup failed. Check available space and folder permissions.{' '}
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
      invoke<Info>('backup_info', { openFolder: false }).then(setInfo)
        .catch(() => setError('Backup history is unavailable. Check folder permissions and try again.'));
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

  const [exportState, setExportState] = useState<'idle' | 'busy' | 'sent' | 'error'>('idle');
  async function exportSqlite() {
    if (exportState === 'busy') return;
    setExportState('busy');
    try {
      if (!writer || !currentHost) throw new Error('No desktop workspace');
      await app.saveWorkspace();
      await currentHost.flush();
      const stored = await writer.inspect();
      if (!stored || stored.revision !== writer.getRevision() || writer.hasPending() || writer.isFenced?.()) {
        throw new Error('Save in progress');
      }
      const { default: wasmUrl } = await import('sql.js/dist/sql-wasm.wasm?url');
      const bytes = await createSqliteExport(stored.data, () => wasmUrl);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/vnd.sqlite3' }));
      link.download = 'StudyFlow-' + new Date().toISOString().slice(0, 19).replace(/:/g, '-') + '.studyflow.sqlite';
      try {
        document.body.append(link);
        link.click();
        setExportState('sent');
      } finally {
        link.remove();
        window.setTimeout(() => URL.revokeObjectURL(link.href), 60000);
      }
    } catch {
      setExportState('error');
    }
  }

  const button = 'inline-flex items-center justify-center gap-2 min-h-9 px-3 py-2 rounded-lg border border-[var(--border-strong)] text-[12.5px] font-semibold hover:bg-[var(--bg-surface-hover)] disabled:opacity-60';
  const primary = button + ' bg-[var(--accent)] text-[var(--accent-fg)] hover:bg-[var(--accent-hover)] border-transparent';
  const card = 'rounded-xl p-4 space-y-4 border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)]';
  const secondary = 'text-[12.5px] leading-relaxed text-[var(--text-secondary)]';
  const date = (time: number) => new Date(time).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });
  const verified = info?.times[0] && !info.error;
  const auto = app.preferences.localBackupAuto !== false;
  const choice = info?.times[slot] ? slot : -1;

  return (
    <div className="space-y-4 text-[13px]">
      <section aria-label="Local backups" className={card}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-[15px] font-semibold flex items-center gap-2">
            <ShieldCheck size={18} aria-hidden /> Local backups
          </h3>
          <span role="status" className="flex items-center gap-2 rounded-full px-2.5 py-1 text-[12px] bg-[var(--bg-surface)]">
            <span aria-hidden className={'h-2 w-2 rounded-full ' + (verified ? 'bg-emerald-500' : 'bg-[var(--text-muted)]')} />
            {pending ? message || 'Saving…' : verified ? 'Verified · ' + date(info.times[0]!) : info ? 'No verified backup' : 'Checking…'}
          </span>
        </div>
        <label className="flex gap-4 items-center justify-between cursor-pointer">
          <span className="space-y-1">
            <strong className="block font-semibold">Automatic backups</strong>
            <span className={'block ' + secondary}>Save changes every 15 minutes, after study records change and on exit. Keep up to eight copies on this PC.</span>
          </span>
          <input type="checkbox" role="switch" aria-label="Automatic backups" className="sr-only peer"
            checked={auto} onChange={e => app.updatePreferences({ localBackupAuto: e.target.checked })} />
          <span aria-hidden className="shrink-0 w-10 rounded-full p-0.5 bg-[var(--border-strong)] peer-checked:bg-[var(--accent)] peer-focus-visible:ring-2 peer-focus-visible:ring-offset-2">
            <span className={'block w-4 h-4 rounded-full shadow transition-transform bg-white ' + (auto ? 'translate-x-5' : '')} />
          </span>
        </label>
        {(failure || error || info?.error) && (
          <p role="alert">{error || 'Could not verify the backup. Check free space and folder permissions, then try again.'}</p>
        )}
        <div className="flex gap-2 flex-wrap">
          <button className={button} disabled={!!pending} onClick={() => {
            setError('');
            void backup(true).catch(() => {});
          }}>Back up now</button>
          <button className={button} onClick={() => {
            setError('');
            void invoke('backup_info', { openFolder: true }).catch(() => setError('Could not open the backup folder.'));
          }}><FolderOpen size={15} aria-hidden />Open backup folder</button>
          <button className={button} aria-expanded={show} onClick={() => setShow(!show)}>
            <History size={15} aria-hidden />Restore backup
          </button>
        </div>
        {show && (
          <div className="flex gap-2 flex-wrap">
            <select
              className={button + ' max-w-full bg-[var(--bg-surface)]'}
              aria-label="Backup to restore"
              value={choice}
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
              key={choice}
              {...props('restore')}
              buttonLabel={choice < 0 ? 'Choose SQLite file' : 'Preview backup'}
              readManaged={
                choice < 0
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
                        fileName: 'Local backup · ' + date(copy.modified),
                        fileSizeBytes: 0,
                        mergedSleepPairs: 0,
                        strippedCloudFields,
                      };
                    }
              }
            />
          </div>
        )}
      </section>
      <section aria-label="SQLite transfer" className={card}>
        <div className="space-y-1.5">
          <h3 className="font-display text-[15px] font-semibold flex items-center gap-2">
            <Database size={18} aria-hidden /> Portable SQLite database
          </h3>
          <p className={secondary}>Export a copy of your workspace, including progress and rewards. Pip conversations and API keys stay on this device.</p>
        </div>
        <div className="flex gap-2 flex-wrap">
          <button className={primary} onClick={exportSqlite} disabled={exportState === 'busy'}>
            <Download size={15} aria-hidden />{exportState === 'busy' ? 'Preparing database…' : 'Export SQLite Database'}
          </button>
          <DatabaseImportModal {...props('import')} buttonLabel="Import SQLite Database" />
        </div>
        {exportState === 'sent' && <p role="status">Download requested. Keep this file somewhere private.</p>}
        {exportState === 'error' && <p role="alert">Could not prepare a verified file. Wait for changes to save and try again. Exports must fit within 128 MB.</p>}
        <p className={secondary}>You can preview a file before restoring. StudyFlow saves a safety copy before replacing your workspace.</p>
      </section>
      <details className="sf-export">
        <summary>Other export options</summary>
        <button className={button + ' mt-2'} onClick={app.exportWorkspace}>Export Workspace JSON</button>
        <p className="mt-1">For archiving only. Choose SQLite to restore in StudyFlow.</p>
      </details>
    </div>
  );
}
