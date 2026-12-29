import { useEffect, useRef, useState } from 'react';
import { isPortableUndoCheckpoint, type PortableBackupControls } from '../../portableStudyBackup';
import { PortableStudyBackupSettings } from './PortableStudyBackupSettings';
import {
  LOCAL_RECOVERY_LEGACY_UNSUPPORTED, LOCAL_RECOVERY_RELOAD, LOCAL_RECOVERY_STALE_TAB,
  type LocalRecoveryControls, type LocalRecoveryPreview, type LocalRecoverySummary, type LocalRecoveryView,
} from '../../localRecovery';

const button = 'min-h-[36px] rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--text-primary)] focus-visible:outline-2 focus-visible:outline-[var(--accent)] disabled:opacity-50';
const primary = 'min-h-[36px] rounded-lg bg-[var(--accent)] px-3 py-1.5 text-[12.5px] font-semibold text-[var(--accent-fg)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:opacity-50';
const timeLabel = (time: number) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(time);

function CheckpointSummary({ checkpoint }: { checkpoint: LocalRecoverySummary }) {
  const count = (n: number, one: string, many = one + 's') => n + ' ' + (n === 1 ? one : many);
  const summary = [
    count(checkpoint.subjects, 'subject'), count(checkpoint.tasks, 'task'),
    count(checkpoint.sessions, 'calendar entry', 'calendar entries'), count(checkpoint.goals, 'goal'),
    count(checkpoint.notes, 'note'), count(checkpoint.recurringSeries ?? 0, 'recurring series', 'recurring series'),
  ];
  return <p className="text-[12.5px] text-[var(--text-secondary)]">{summary.join(', ')}</p>;
}

export function LocalRecoverySettings({ controls, portable, portableOnly = false }: {
  controls?: LocalRecoveryControls;
  portable?: PortableBackupControls;
  portableOnly?: boolean;
}) {
  const status = controls?.status;
  const [view, setView] = useState<LocalRecoveryView>();
  const [preview, setPreview] = useState<LocalRecoveryPreview>();
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const checkpoint = view?.checkpoint;
  const portableUndo = checkpoint && isPortableUndoCheckpoint(checkpoint.id);
  const showUndo = portableOnly && portable && controls && (portableUndo || message || error === LOCAL_RECOVERY_RELOAD);

  useEffect(() => {
    let current = true;
    setView(undefined);
    setPreview(undefined);
    setError('');
    setMessage('');
    if (status) void status().then(next => {
      if (current) setView(next);
    }, failure => {
      if (!current) return;
      const detail = failure instanceof Error ? failure.message : '';
      setError(detail === LOCAL_RECOVERY_LEGACY_UNSUPPORTED || detail === LOCAL_RECOVERY_STALE_TAB
        ? detail : 'This workspace could not open local recovery.');
    });
    return () => { current = false; };
  }, [status]);

  const restored = controls?.restored;
  useEffect(() => {
    if (!restored) return;
    if (restored.source === 'checkpoint') {
      setMessage('Study records restored. The previous records can be restored from this screen.');
    }
    restored.acknowledge();
  }, [restored]);

  useEffect(() => {
    const modal = dialog.current;
    if (preview && modal && !modal.open) modal.showModal();
    if (!preview && modal?.open) modal.close();
  }, [preview]);

  async function perform(action: () => Promise<void>) {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError('');
    setMessage('');
    try { await action(); }
    catch (failure) {
      setPreview(undefined);
      setError(failure instanceof Error ? failure.message : 'Could not use local recovery.');
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <>
    {portable && <PortableStudyBackupSettings controls={portable} restored={restored?.source === 'file'} onRestored={view => {
      setView(view);
      setPreview(undefined);
      setError('');
      setMessage('');
    }} />}
    {(!portableOnly || showUndo) && <section aria-label={portableOnly ? 'Portable restore undo' : 'Same-browser recovery'} className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface-subtle)] p-4">
      <h3 className="font-display text-[14px] font-semibold text-[var(--text-primary)]">{portableOnly ? 'Undo last backup restore' : 'Same-browser recovery'}</h3>
      {!controls ? (
        <p className="mt-2 text-[12.5px] text-[var(--text-secondary)]">Available in the standard signed-in browser workspace only.</p>
      ) : (
        <div className="mt-1 space-y-3">
          {portableOnly ? <p className="text-[12.5px] text-[var(--text-muted)]">
            Review the study records saved just before the last file restore.
          </p> : <p className="text-[12.5px] text-[var(--text-muted)]">
            Save one checkpoint for this StudyFlow account in this browser. Nothing is uploaded.
            Clearing the browser’s site data removes it. For a copy you can keep outside this browser, use a file download.
          </p>}
          {view ? checkpoint ? (
            <div>
              <p className="text-[13px] font-medium text-[var(--text-primary)]">
                {checkpoint.kind === 'before-restore' ? 'Before last restore' : 'Saved checkpoint'} · {timeLabel(checkpoint.capturedAt)}
              </p>
              <CheckpointSummary checkpoint={checkpoint} />
            </div>
          ) : <p className="text-[12.5px] text-[var(--text-secondary)]">No local checkpoint saved.</p>
            : !error ? <p className="text-[12.5px] text-[var(--text-secondary)]">Checking local storage…</p> : null}
          {message && <p role="status" className="text-[12.5px] text-[var(--text-primary)]">{message}</p>}
          {error && <p role="alert" className="text-[12.5px] text-[var(--text-primary)]">{error}</p>}
          {error === LOCAL_RECOVERY_RELOAD ? (
            <button type="button" className={button} onClick={() => window.location.reload()}>Reload to see saved restore</button>
          ) : view && (
            <>
              <div className="flex flex-wrap gap-2">
                {!portableOnly && <button className={button} type="button" disabled={busy} onClick={() => void perform(async () => {
                  setView(await controls.capture());
                  setMessage('Checkpoint saved in this browser.');
                })}>
                  {checkpoint ? 'Replace local checkpoint' : 'Save local checkpoint'}
                </button>}
                <button className={primary} type="button" disabled={busy || !checkpoint || (portableOnly && !portableUndo)} onClick={() => void perform(async () => {
                  const next = await controls.prepareRestore();
                  if (portableOnly && (!next.checkpoint || !isPortableUndoCheckpoint(next.checkpoint.id))) {
                    throw new Error('The file restore can no longer be undone. Reopen Settings to check for a newer restore.');
                  }
                  setPreview(next);
                })}>
                  {portableOnly ? 'Review undo' : 'Review restore'}
                </button>
              </div>
              {checkpoint && !portableOnly && <p className="text-[12px] text-[var(--text-muted)]">Replacing the checkpoint removes the older copy.</p>}
            </>
          )}
        </div>
      )}
      <dialog
        ref={dialog}
        aria-labelledby="local-recovery-review-title"
        onCancel={event => {
          event.preventDefault();
          if (!busyRef.current) setPreview(undefined);
        }}
        className="m-auto w-[min(29rem,calc(100%-2rem))] rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5 text-[var(--text-primary)] backdrop:bg-black/50"
      >
        <h4 id="local-recovery-review-title" className="text-[16px] font-semibold">Review local restore</h4>
        {preview?.checkpoint && (
          <div className="mt-3 space-y-2">
            <p className="text-[13px]">Checkpoint from {timeLabel(preview.checkpoint.capturedAt)}:</p>
            <CheckpointSummary checkpoint={preview.checkpoint} />
            {!isPortableUndoCheckpoint(preview.checkpoint.id) && (
              <p className="text-[12.5px] text-[var(--text-secondary)]">
                Recurring series now: {preview.currentRecurringSeries ?? 0}; after restore: {preview.checkpoint.recurringSeries ?? 0}.
              </p>
            )}
            <p className="text-[12.5px] text-[var(--text-secondary)]">
              {isPortableUndoCheckpoint(preview.checkpoint.id)
                ? 'Undo this portable restore by replacing subjects, tasks, one-off calendar entries and goals. Other data stays here. A stale idle Focus selection may be cleared. Newly added dependent study resources prevent undo.'
                : 'Restore replaces study records and recurring schedules, but keeps sign-in, settings, and saved Pip memory. A stale idle Focus selection may be cleared.'}
              {' The current study records become the single new checkpoint, so you can undo from here.'}
            </p>
          </div>
        )}
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button className={button} type="button" autoFocus disabled={busy} onClick={() => setPreview(undefined)}>Cancel</button>
          <button className={primary} type="button" disabled={busy || !controls || !preview} onClick={() => {
            if (!controls || !preview) return;
            void perform(async () => {
              setView(await controls.restore(preview));
              setPreview(undefined);
              setMessage('Study records restored. The previous records can be restored from this screen.');
            });
          }}>
            {busy ? 'Restoring…' : 'Restore study records'}
          </button>
        </div>
      </dialog>
    </section>}
    </>
  );
}
