import { useEffect, useRef } from 'react';
import { Database, ShieldCheck, TriangleAlert } from 'lucide-react';
import type { Choice, Plan } from './client';
import { pcImportChoice } from '../../companion/protocol';

const phases = [
  'Receiving the database',
  'Checking records and attachments',
  'Verifying your recovery copy',
  'Preparing the new database',
  'Saving on this phone',
  'Confirming with Windows',
  'Import complete',
];

export function SyncReview({
  plan,
  peer,
  busy,
  submit,
  auto,
  step,
  problem,
}: {
  plan: Plan;
  peer: string;
  busy: boolean;
  auto: boolean;
  step?: number;
  problem: string;
  submit: (decision: { plan: Plan; choices: Record<string, Choice> }) => void;
}) {
  const phase = Math.floor(step ?? 0);
  const dialog = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const sheet = dialog.current;
    if (!sheet) return;
    if (auto || step !== undefined) sheet.showModal();
    return () => sheet.close();
  }, [auto, step !== undefined]);
  if (!plan.pcImport) return null;
  const total = Object.values(plan.pcImport.counts).reduce((sum, count) => sum + count, 0);
  return (
    <>
      <button className="resume-import" onClick={() => dialog.current?.showModal()}>
        Import from Windows
      </button>
      <dialog
        ref={dialog}
        className="database-import"
        data-sync-review=""
        aria-labelledby="import-title"
        onCancel={(e) => {
          if (step !== undefined) e.preventDefault();
        }}
      >
        <header>
          <Database size={24} />
          <div>
            <h2 id="import-title">Import StudyFlow Database</h2>
            <small>
              {peer} · {total.toLocaleString()} records
            </small>
          </div>
        </header>
        {step === undefined ? (
          <>
            <p className="import-warning">
              <TriangleAlert size={18} /> <strong>Replace all study data on this phone?</strong>
            </p>
            <p>
              The Windows database will replace local records, including any draft or active phone timer. Your
              PC stays unchanged.
            </p>
            <p className="import-warning">
              <ShieldCheck size={18} /> We’ll save and verify a recovery copy on this phone first.
            </p>
            {!!plan.pcImport.existingMissingLinks && (
              <p role="status">
                {plan.pcImport.existingMissingLinks} missing links in the PC database will be preserved.
              </p>
            )}
            {problem && <p role="alert">{problem}</p>}
            <button
              className="primary first-sync-apply"
              disabled={busy}
              onClick={() => submit({ plan, choices: { [pcImportChoice]: 'pc' } })}
            >
              Pair &amp; import
            </button>
            <button disabled={busy} onClick={() => dialog.current?.close()}>
              Not now
            </button>
          </>
        ) : (
          <div role="status" aria-live="polite">
            <strong>{phases[phase]}</strong>
            <progress aria-label="Database import progress" max={6} value={step} />
            <small>{phase} of 6 steps complete</small>
            <p>Keep both apps open.</p>
          </div>
        )}
      </dialog>
    </>
  );
}
