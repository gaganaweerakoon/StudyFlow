import { useEffect, useRef, useState } from 'react';
import { LOCAL_RECOVERY_RELOAD, type LocalRecoveryView } from '../../localRecovery';
import type { PortableBackupControls, PortableCounts, PortableRestorePreview, PortableReviewedItems } from '../../portableStudyBackup';

const button = 'min-h-[36px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:opacity-50';
const primary = 'min-h-[36px] rounded-lg bg-[var(--accent)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--accent-fg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:opacity-50';
const counts: [keyof PortableCounts, string][] = [
  ['subjects', 'Subjects'], ['units', 'Syllabus units'], ['chapters', 'Syllabus chapters'],
  ['tasks', 'Tasks'], ['subtasks', 'Subtasks'], ['sessions', 'One-off calendar entries'],
  ['goals', 'Goals'], ['milestones', 'Goal milestones'],
];

const pageSize = 8;
const itemGroups = [['subjects', 'Subjects'], ['tasks', 'Tasks'], ['sessions', 'Calendar entries'], ['goals', 'Goals']] as const;
function ExactFileItems({ items }: { items: PortableReviewedItems }) {
  const [group, setGroup] = useState<keyof PortableReviewedItems>('tasks');
  const [page, setPage] = useState(0);
  const rows = items[group];
  const start = page * pageSize;
  const end = Math.min(rows.length, start + pageSize);
  return (
    <details className="mt-3 text-[12.5px]">
      <summary className="cursor-pointer font-medium">Inspect exact file items</summary>
      <div className="mt-2 flex items-center gap-2">
        <label htmlFor="portable-backup-item-type">File item type</label>
        <select id="portable-backup-item-type" value={group} onChange={event => {
          const next = itemGroups.find(([key]) => key === event.currentTarget.value)?.[0];
          if (next) { setGroup(next); setPage(0); }
        }}>
          {itemGroups.map(([key,label]) => <option key={key} value={key}>{label}</option>)}
        </select>
      </div>
      {rows.length ? <>
        <ul className="mt-2 max-h-36 overflow-auto rounded border border-[var(--border-subtle)] px-2">
          {rows.slice(start, end).map(row => <li key={row.id} className="my-1 break-all">
            {row.label || '(Untitled)'}{row.date && <span> · {row.date}</span>} <small className="text-[var(--text-muted)]">({row.id})</small>
          </li>)}
        </ul>
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span>{start + 1}–{end} of {rows.length}</span>
          <button className={button} type="button" disabled={page === 0} onClick={() => setPage(page - 1)}>Previous items</button>
          <button className={button} type="button" disabled={end === rows.length} onClick={() => setPage(page + 1)}>Next items</button>
        </div>
      </> : <p>No items in this group.</p>}
    </details>
  );
}

export function PortableStudyBackupSettings({ controls, onRestored, restored }: {
  restored?: boolean;
  controls: PortableBackupControls;
  onRestored: (view: LocalRecoveryView) => void;
}) {
  const [preview, setPreview] = useState<PortableRestorePreview>();
  const [message, setMessage] = useState('');
  useEffect(() => {
    if (restored) setMessage('Study backup restored. The previous study records are in Same-browser recovery.');
  }, [restored]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const previewRef = useRef<PortableRestorePreview | undefined>(undefined);
  const live = useRef(true);
  const busyRef = useRef(false);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      previewRef.current = undefined;
    };
  }, []);
  useEffect(() => {
    if (preview && dialog.current && !dialog.current.open) dialog.current.showModal();
    if (!preview && dialog.current?.open) dialog.current.close();
  }, [preview]);

  const cancel = () => {
    if (busyRef.current) return;
    if (previewRef.current) controls.cancel(previewRef.current);
    setPreview(undefined);
    previewRef.current = undefined;
  };

  async function perform(action: () => void | Promise<void>) {
    if (!live.current || busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try { await action(); }
    catch (cause) {
      if (!live.current) return;
      if (previewRef.current) controls.cancel(previewRef.current);
      previewRef.current = undefined;
      setPreview(undefined);
      setError(cause instanceof Error ? cause.message : 'Could not use this portable backup.');
    } finally {
      busyRef.current = false;
      if (live.current) setBusy(false);
    }
  }

  return (
    <section aria-label="Portable study backup" className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-4">
      <h3 className="font-display text-[14px] font-semibold text-[var(--text-primary)]">Portable study backup</h3>
      <p className="mt-1 text-[12.5px] text-[var(--text-muted)]">
        Download and restore subjects and syllabus, tasks, one-off calendar entries, and goals. The JSON file stays on your device.
        Version 1 excludes notes, flashcards, practice tests, study history, Pip, and account or app settings.
        Workspaces with recurring schedules or imported legacy data cannot use this format yet.
      </p>
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={button} disabled={busy || error === LOCAL_RECOVERY_RELOAD}
          onClick={() => void perform(() => controls.download())}>
          Download study backup
        </button>
        <button type="button" className={button} disabled={busy || error === LOCAL_RECOVERY_RELOAD}
          onClick={() => picker.current?.click()}>
          Choose study backup to restore
        </button>
        <input ref={picker} hidden type="file" accept=".json,application/json" onChange={event => {
          const file = event.currentTarget.files?.[0];
          event.currentTarget.value = '';
          if (!file) return;
          void perform(async () => {
            const next = await controls.prepare(file);
            if (live.current) {
              previewRef.current = next;
              setPreview(next);
            } else controls.cancel(next);
          });
        }} />
      </div>
      {message && <p role="status" className="mt-2 text-[12.5px]">{message}</p>}
      {error && <p role="alert" className="mt-2 text-[12.5px]">{error}</p>}
      {error === LOCAL_RECOVERY_RELOAD && <button className={button} type="button" onClick={() => window.location.reload()}>Reload saved study records</button>}
      <dialog ref={dialog} aria-labelledby="portable-study-restore-title"
        onCancel={event => { event.preventDefault(); cancel(); }}
        className="m-auto max-h-[calc(100dvh-2rem)] w-[min(32rem,calc(100%-2rem))] overflow-auto rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 text-[var(--text-primary)] backdrop:bg-black/50">
        <h4 id="portable-study-restore-title" className="text-[16px] font-semibold">Review portable study restore</h4>
        {preview && <>
          <p className="mt-2 text-[12.5px]">Backup created {new Intl.DateTimeFormat(undefined,
            { dateStyle: 'medium', timeStyle: 'short' }).format(preview.createdAt)}.</p>
          <table className="mt-2 w-full text-left text-[12.5px]">
            <thead><tr><th scope="col">Study records</th><th scope="col">Current</th><th scope="col">From file</th></tr></thead>
            <tbody>{counts.map(([key, label]) => <tr key={key}>
              <th scope="row" className="font-normal">{label}</th><td>{preview.current[key]}</td><td>{preview.incoming[key]}</td>
            </tr>)}</tbody>
          </table>
          <ExactFileItems items={preview.items} />
          <p className="mt-3 text-[12.5px]">
            Restore replaces these records in the current workspace. Your account, Pip, and settings are unchanged.
            The current study records replace the one same-browser checkpoint, so you can undo the restore.
          </p>
        </>}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button type="button" className={button} autoFocus disabled={busy} onClick={cancel}>Cancel</button>
          <button type="button" className={primary} disabled={busy || !preview} onClick={() => {
            const accepted = previewRef.current;
            if (!accepted || accepted !== preview) return;
            void perform(async () => {
              const view = await controls.confirm(accepted);
              if (!live.current) return;
              previewRef.current = undefined;
              setPreview(undefined);
              onRestored(view);
              setMessage('Study backup restored. The previous study records are in Same-browser recovery.');
            });
          }}>{busy ? 'Restoring…' : 'Restore study backup'}</button>
        </div>
      </dialog>
    </section>
  );
}
