import { useEffect, useMemo, useRef, useState } from 'react';
import type { PortableV2Preview } from '../portableStudyBackupV2';
import type { Session } from './session';

export interface DriveBackupItem {
  id: string;
  createdAt: number;
  device: string;
  version: number;
  byteSize: number;
}

type VerifiedDriveBackup = DriveBackupItem & { verifiedAt: number };
interface DriveBackupStatus {
  authorization: 'connect' | 'connected' | 'reauthenticate';
  backups: readonly DriveBackupItem[];
  lastVerified?: VerifiedDriveBackup;
}

export interface BackupPanelControls {
  // Rejection messages from these trusted adapters are shown to the user.
  download(session: Session): Promise<void>;
  // Enforce the size limit before reading, then validate the owner-bound preview.
  inspectFile(session: Session, file: File): Promise<PortableV2Preview>;
  // The store must verify the staged destination on reopen and atomically
  // recheck owner and revision before publishing the separate workspace.
  restore(session: Session, preview: PortableV2Preview, mode: 'separate'): Promise<{ workspaceId: string }>;
  drive?: {
    // Report expired or revoked grants as reauthenticate. Only checked app-data
    // versions for the current owner may appear in the returned catalog.
    status(session: Session): Promise<DriveBackupStatus>;
    authorize(session: Session): Promise<void>;
    // Return only after the uploaded backup has been verified.
    upload(session: Session): Promise<VerifiedDriveBackup>;
    inspect(session: Session, id: string): Promise<PortableV2Preview>;
  };
}

type Source = { file: File } | { driveItem: DriveBackupItem };
type Review = Readonly<{ sourceName: string; preview: PortableV2Preview }>;

export class BackupReviewFlow {
  private review?: Review;
  private busy = false;

  constructor(readonly session: Session, private readonly controls: BackupPanelControls) {}

  async run<T>(operation: () => Promise<T>): Promise<T> {
    this.session.signal.throwIfAborted();
    if (this.busy) throw new Error('A backup operation is in progress.');
    this.busy = true;
    try {
      const result = await operation();
      this.session.signal.throwIfAborted();
      return result;
    } finally {
      this.busy = false;
    }
  }

  inspect(source: Source) {
    return this.run(async () => {
      this.review = undefined;
      let preview: PortableV2Preview;
      let sourceName: string;
      if ('file' in source) {
        preview = await this.controls.inspectFile(this.session, source.file);
        sourceName = source.file.name;
      } else {
        if (!this.controls.drive) throw new Error('Drive backup is unavailable.');
        preview = await this.controls.drive.inspect(this.session, source.driveItem.id);
        sourceName = 'Google Drive backup';
      }
      this.session.signal.throwIfAborted();
      return this.review = Object.freeze({ sourceName, preview });
    });
  }

  cancel(review: Review) {
    if (this.review === review) this.review = undefined;
  }

  restore(review: Review) {
    return this.run(async () => {
      if (this.review !== review) throw new Error('Inspect the backup again before restoring.');
      this.review = undefined;
      return this.controls.restore(this.session, review.preview, 'separate');
    });
  }
}

const button = 'min-h-9 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)] disabled:opacity-50';
const recordLabels: Record<keyof PortableV2Preview['manifest']['counts'], string> = {
  subjects: 'Subjects', units: 'Syllabus units', chapters: 'Chapters', topics: 'Topics', tasks: 'Tasks',
  subtasks: 'Subtasks', sessions: 'Calendar entries', goals: 'Goals', milestones: 'Milestones',
  recurringSeries: 'Recurring series', recurrenceExceptions: 'Recurrence exceptions',
  recurrenceOverrides: 'Recurrence overrides', removedOccurrences: 'Removed occurrences',
};
const changeLabels: Record<keyof PortableV2Preview['changes'], string> = {
  added: 'Added', changed: 'Changed', skipped: 'Skipped (matching)', conflicting: 'Conflicting',
  localOnly: 'Local only',
};

function formatDate(timestamp: number, timeZone?: string) {
  const date = new Date(timestamp);
  return Number.isFinite(+date)
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone }).format(date)
    : 'Unknown date';
}

function formatSize(bytes: number) {
  return new Intl.NumberFormat(undefined, { style: 'unit', unit: 'byte', unitDisplay: 'long' }).format(bytes);
}

export function BackupPreviewDetails({ review }: { review: Review }) {
  const { manifest, byteSize, changes, warnings } = review.preview;
  return (
    <div className="space-y-3 text-sm">
      <p className="break-words">{review.sourceName} · Version {manifest.version} · {formatSize(byteSize)}</p>
      <p className="break-words">Created {formatDate(manifest.createdAt, manifest.timeZone)} ({manifest.timeZone}) on {manifest.device}.</p>
      <table className="w-full text-left">
        <caption className="text-left font-semibold">Records in this backup</caption>
        <tbody>{(Object.keys(recordLabels) as (keyof typeof recordLabels)[]).map(key => (
          <tr key={key}><th scope="row" className="font-normal">{recordLabels[key]}</th><td>{manifest.counts[key]}</td></tr>
        ))}</tbody>
      </table>
      <table className="w-full text-left">
        <caption className="text-left font-semibold">Compared with your current workspace</caption>
        <tbody>{(Object.keys(changeLabels) as (keyof typeof changeLabels)[]).map(key => (
          <tr key={key}><th scope="row" className="font-normal">{changeLabels[key]}</th><td>{changes[key]}</td></tr>
        ))}</tbody>
      </table>
      <details>
        <summary className="cursor-pointer font-medium">Excluded content</summary>
        <ul className="list-disc pl-5">{manifest.excluded.map(label => <li key={label}>{label}</li>)}</ul>
      </details>
      {warnings.length > 0 && (
        <div className="space-y-1">
          <h4 className="font-semibold">Missing local dependencies</h4>
          <ul className="list-disc pl-5">{warnings.map(warning => <li key={warning}>{warning}</li>)}</ul>
          <p>{manifest.dependencies.notes} notes · {manifest.dependencies.uploadedFiles} uploaded files · {manifest.dependencies.noteResourceLinks} note resource links</p>
        </div>
      )}
      <p>Restore creates a separate workspace on this device. Your current workspace and Drive backups are kept.</p>
    </div>
  );
}

interface State {
  flow: BackupReviewFlow;
  busy?: string;
  status?: DriveBackupStatus;
  review?: Review;
  message?: string;
  error?: string;
}

export function BackupPanel({ session, controls }: { session: Session; controls: BackupPanelControls }) {
  const flow = useMemo(() => new BackupReviewFlow(session, controls), [session, controls]);
  const [state, setState] = useState<State>({ flow });
  const [expired, setExpired] = useState<Session>();
  const active = useRef<BackupReviewFlow | undefined>(undefined);
  const performing = useRef<BackupReviewFlow | undefined>(undefined);
  const picker = useRef<HTMLInputElement>(null);
  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const inspectTrigger = useRef<HTMLButtonElement | undefined>(undefined);
  const stateForFlow: State = state.flow === flow ? state : { flow };
  const drive = controls.drive;
  const { review, status, busy, message, error } = stateForFlow;

  useEffect(() => {
    active.current = flow;
    const expire = () => setExpired(session);
    session.signal.addEventListener('abort', expire, { once: true });
    return () => {
      active.current = undefined;
      session.signal.removeEventListener('abort', expire);
    };
  }, [flow, session]);

  useEffect(() => {
    if (review) {
      reviewHeading.current?.focus();
    } else if (!busy && inspectTrigger.current) {
      inspectTrigger.current.focus();
      inspectTrigger.current = undefined;
    }
  }, [review, busy]);

  async function perform(label: string, task: () => Promise<Partial<State>>, failure: string, closeReview = false) {
    if (active.current !== flow || performing.current === flow || session.signal.aborted) return;
    performing.current = flow;
    setState({ ...stateForFlow, review: closeReview ? undefined : review, busy: label, error: undefined, message: undefined });
    try {
      const update = await task();
      if (active.current === flow && !session.signal.aborted) {
        setState(current => ({ ...current, ...update, busy: undefined }));
      }
    } catch (cause) {
      if (active.current === flow && !session.signal.aborted) {
        const error = cause instanceof Error ? cause.message : failure;
        setState(current => ({ ...current, review: undefined, error, busy: undefined }));
      }
    } finally {
      if (performing.current === flow) performing.current = undefined;
    }
  }

  if (session.signal.aborted || expired === session) return null;
  const disabled = Boolean(review || busy);
  const connected = status?.authorization === 'connected';

  function inspect(source: Source) {
    void perform('Inspecting backup…', async () => ({ review: await flow.inspect(source) }), 'Could not inspect this backup.');
  }

  function refreshDrive() {
    if (!drive) return;
    void perform('Checking Drive backups…', () => flow.run(async () => ({
      status: await drive.status(session),
    })), 'Could not check Drive backups.');
  }

  return (
    <section aria-label="Study backup and restore" className="space-y-4 rounded-xl border border-[var(--border-subtle)] p-4">
      <h2 className="text-base font-semibold">Study backup and restore</h2>
      <p className="text-sm">Portable backups include subjects, syllabus, tasks, calendar entries and recurring schedules, and goals. Notes, uploads, Pip conversations and credentials stay outside this backup.</p>
      <div className="flex flex-wrap gap-2">
        <button className={button} type="button" disabled={disabled} onClick={() => void perform(
          'Preparing download…', () => flow.run(async () => {
            await controls.download(session);
            return { message: 'Study backup download prepared.' };
          }), 'Could not download a study backup.')}>Download study backup</button>
        <button className={button} type="button" disabled={disabled} onClick={event => {
          inspectTrigger.current = event.currentTarget;
          picker.current?.click();
        }}>Inspect backup file</button>
        <input aria-label="Choose StudyFlow backup file" ref={picker} hidden type="file" accept=".json,application/json"
          onChange={event => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file && !disabled) inspect({ file });
          }} />
      </div>
      {drive && (
        <div className="space-y-2">
          <h3 className="font-semibold">Google Drive backups</h3>
          <p className="text-sm">Connect separately to save portable backups in StudyFlow’s private Drive app data.</p>
          <div className="flex flex-wrap gap-2">
            {(!connected || error) && <button className={button} type="button" disabled={disabled} onClick={() => void perform(
              'Connecting Drive…', () => flow.run(async () => {
                await drive.authorize(session);
                session.signal.throwIfAborted();
                return { status: await drive.status(session) };
              }), 'Could not authorize Drive backups.')}>{status && status.authorization !== 'connect' ? 'Reconnect Drive' : 'Connect Drive for backups'}</button>}
            <button className={button} type="button" disabled={disabled} onClick={refreshDrive}>Refresh Drive backups</button>
            {connected && <button className={button} type="button" disabled={disabled} onClick={() => void perform(
              'Creating and verifying Drive backup…', () => flow.run(async () => {
                const lastVerified = await drive.upload(session);
                return {
                  status: { ...status, lastVerified, backups: [lastVerified, ...status.backups.filter(item => item.id !== lastVerified.id)] },
                  message: 'Drive backup verified.',
                };
              }), 'Could not verify a new Drive backup.')}>Back up to Drive now</button>}
          </div>
          {status?.lastVerified && <p className="break-words text-sm">
            Last verified {formatDate(status.lastVerified.verifiedAt)} · {status.lastVerified.device} · Version {status.lastVerified.version} · {formatSize(status.lastVerified.byteSize)}
          </p>}
          {connected && (status.backups.length > 0 ? (
            <ul className="space-y-1">
              {status.backups.map(item => (
                <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="break-words">{formatDate(item.createdAt)} · {item.device} · Version {item.version} · {formatSize(item.byteSize)}</span>
                  <button className={button} type="button" disabled={disabled} aria-label={'Inspect Drive backup from ' + formatDate(item.createdAt) + ' on ' + item.device}
                    onClick={event => {
                      inspectTrigger.current = event.currentTarget;
                      inspect({ driveItem: item });
                    }}>Inspect backup</button>
                </li>
              ))}
            </ul>
          ) : <p className="text-sm">No Drive backups found.</p>)}
        </div>
      )}
      {review && (
        <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] p-3">
          <h3 ref={reviewHeading} tabIndex={-1} className="font-semibold">Review separate workspace restore</h3>
          <BackupPreviewDetails review={review} />
          <div className="flex flex-wrap gap-2">
            <button className={button} type="button" onClick={() => {
              flow.cancel(review);
              setState({ ...stateForFlow, review: undefined });
            }}>Cancel</button>
            <button className={button} type="button" onClick={() => void perform(
              'Restoring and verifying separate workspace…', async () => {
                const restored = await flow.restore(review);
                return {
                  review: undefined,
                  message: 'Separate workspace restored and verified. Workspace ID ' + restored.workspaceId + '.',
                };
              }, 'Could not restore the separate workspace.', true)}>Confirm separate workspace restore</button>
          </div>
        </div>
      )}
      <div role="status" className="text-sm">{busy ?? message}</div>
      {error && <p role="alert" className="text-sm text-rose-500">{error}</p>}
    </section>
  );
}
