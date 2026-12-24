import { useEffect, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { reviews } from './desktopExchange';
import type { Choices, Plan, Row } from './protocol';

const labels = { pc: 'Keep Windows', phone: 'Keep phone', both: 'Keep both', merge: 'Merge fields' };
const direction = (r: Row) =>
  r.kind === 'delete'
    ? r.pc
      ? 'Remove on Windows'
      : 'Remove on phone'
    : r.source === 'pc'
      ? 'Windows → phone'
      : r.source === 'phone'
        ? 'Phone → Windows'
        : r.kind === 'conflict'
          ? 'Conflict'
          : r.options.includes('merge')
            ? 'Both directions'
            : (r.reason ?? 'Compare versions');
const hasFiles = (r: Row) =>
  [r.pc, r.phone].some((row) => row && 'assets' in row && Array.isArray(row.assets) && row.assets.length);
const trigger = 'studyflow-open-review';
const useView = () => useSyncExternalStore(reviews.subscribe, reviews.read);
export function SyncStatus() {
  const v = useView();
  return (
    <div className="sync-status space-y-2 text-sm" aria-live="polite">
      <p>
        Workspace sync · {v.state.replaceAll('-', ' ')} {v.message}
      </p>
      {v.plan && (
        <button type="button" onClick={() => window.dispatchEvent(new Event(trigger))}>
          Review {v.plan.rows.length} changes
        </button>
      )}
      <button type="button" className="block underline" onClick={() => reviews.pause(v.state !== 'paused')}>
        {v.state === 'paused' ? 'Resume sync' : 'Pause sync'}
      </button>
    </div>
  );
}
function title(row: Row) {
  const record = (row.phone ?? row.pc ?? {}) as Record<string, unknown>;
  const text = [record.title, record.name, record.front, record.question, record.date].find(
    (v) => typeof v === 'string' && v.trim(),
  );
  return text ? String(text).slice(0, 120) : row.key.split('/')[0] + ' · ' + row.kind;
}
function details(row: Row) {
  const pc = row.pc as Record<string, unknown> | null,
    phone = row.phone as Record<string, unknown> | null;
  const format = (value: unknown) =>
    value === undefined ? '—' : typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return [...new Set([...Object.keys(pc ?? {}), ...Object.keys(phone ?? {})])]
    .filter((k) => !/^(id|sync|assets)$|Id$/i.test(k) && format(pc?.[k]) !== format(phone?.[k]))
    .map((k) => (
      <div key={k} className="mt-2">
        <strong>{k}</strong>
        <div className="grid grid-cols-2 gap-3">
          {[pc, phone].map((v, i) => (
            <div className="min-w-0" key={i}>
              <span>{i ? 'Phone' : 'Windows'}</span>
              <pre className="max-h-44 overflow-auto whitespace-pre-wrap break-words text-xs">
                {format(v?.[k])}
              </pre>
            </div>
          ))}
        </div>
      </div>
    ));
}
function Review({ plan, at, deciding }: { plan: Plan; at?: number; deciding?: boolean }) {
  const [open, setOpen] = useState(
    () => !document.querySelector('input:focus,textarea:focus,[contenteditable=true]:focus,[role=dialog]'),
  );
  const [selected, setSelected] = useState<Choices>({});
  const [filter, setFilter] = useState('');
  const [expanded, expand] = useState(false);
  const [summary, setSummary] = useState(false);
  const [error, setError] = useState('');
  const [names, setNames] = useState({ phone: 'Phone', pc: 'Windows' });
  useEffect(() => {
    const reopen = () => setOpen(true);
    window.addEventListener(trigger, reopen);
    void invoke<typeof names>('local_companion', { action: 'status' })
      .then((v) => {
        if (v?.phone) setNames(v);
      })
      .catch(() => {});
    return () => window.removeEventListener(trigger, reopen);
  }, []);
  const count = Object.keys(selected).length;
  const defer = () => {
    setOpen(false);
    setSummary(false);
  };
  if (!open)
    return (
      <button
        className="fixed bottom-5 right-5 z-[100] rounded-xl bg-indigo-700 px-4 py-3 text-sm text-white shadow-lg"
        onClick={() => setOpen(true)}
      >
        Review offline changes ({plan.rows.length})
      </button>
    );
  const visible = plan.rows.filter((r) =>
    summary ? selected[r.id] : !filter || r.kind === filter || (filter === 'files' && hasFiles(r)),
  );
  return (
    <div
      className="fixed inset-0 z-[110] flex items-center justify-center bg-black/50 p-5"
      onKeyDown={(e) => {
        if (e.key === 'Escape') defer();
      }}
    >
      <section
        role="dialog"
        aria-modal="true"
        aria-label="Review offline changes"
        className={`sync-modal flex max-h-[90vh] w-full max-w-xl flex-col gap-3 rounded-2xl p-5 text-sm shadow-xl`}
      >
        <h2 className="text-lg font-semibold">
          {summary ? 'Confirm selected changes' : 'Review offline changes'}
        </h2>
        <p>
          {names.pc} ↔ {names.phone} · Last sync {at ? new Date(at).toLocaleString() : 'never'}
        </p>
        <p className="font-medium">
          {['add', 'edit', 'move', 'delete', 'conflict', 'unsupported']
            .map((kind) => {
              const n = plan.rows.filter((row) => row.kind === kind).length;
              return n
                ? n +
                    ' ' +
                    {
                      add: 'new',
                      edit: 'edited',
                      move: 'moved',
                      delete: 'deleted',
                      conflict: 'conflicting',
                      unsupported: 'unsupported',
                    }[kind]
                : '';
            })
            .filter(Boolean)
            .join(' · ')}
        </p>
        {!summary && (
          <div className="flex flex-wrap gap-3">
            {(['phone', 'pc'] as const).map((side) => (
              <button
                key={side}
                disabled={deciding}
                className="rounded-lg border px-3 py-2"
                onClick={() => {
                  const choices: Choices = {};
                  for (const row of plan.rows) if (row.options.includes(side)) choices[row.id] = side;
                  setSelected(choices);
                  setError('');
                  if (Object.keys(choices).length !== plan.rows.length) expand(true);
                }}
              >
                {side === 'phone' ? 'Accept phone changes' : 'Keep PC data'}
              </button>
            ))}
            <button className="underline" onClick={() => expand(!expanded)}>
              {expanded ? 'Hide details' : 'Review individually'}
            </button>
          </div>
        )}
        {expanded && !summary && (
          <label>
            Show{' '}
            <select className="rounded border p-1" value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="">All ({plan.rows.length})</option>
              {['add', 'edit', 'move', 'delete', 'conflict', 'files', 'unsupported'].map((k) => (
                <option key={k} value={k}>
                  {k} ({plan.rows.filter((r) => (k === 'files' ? hasFiles(r) : r.kind === k)).length})
                </option>
              ))}
            </select>
          </label>
        )}
        {(expanded || summary) && (
          <div className="min-h-0 overflow-y-auto">
            {!visible.length && <p role="status">No changes match this filter.</p>}
            {visible.map((r) => (
              <article className="space-y-2 border-t py-3" key={r.id}>
                <p className="break-words font-semibold">
                  {title(r)} · {direction(r)}
                </p>
                {r.reason && <p>{r.reason}</p>}
                <details>
                  <summary>Compare changes</summary>
                  {details(r)}
                </details>
                {summary ? (
                  <strong>
                    {(selected[r.id] === 'pc' && !r.pc) || (selected[r.id] === 'phone' && !r.phone)
                      ? 'Confirm deletion'
                      : labels[selected[r.id]]}
                  </strong>
                ) : (
                  <label>
                    Decision{' '}
                    <select
                      aria-label={'Decision for ' + title(r)}
                      value={selected[r.id] ?? ''}
                      className="rounded border p-1"
                      onChange={(e) => {
                        const choices = { ...selected };
                        const option = r.options.find((v) => v === e.target.value);
                        if (option) choices[r.id] = option;
                        else delete choices[r.id];
                        setSelected(choices);
                        setError('');
                      }}
                    >
                      <option value="">Defer</option>
                      {r.options.map((v) => (
                        <option key={v} value={v}>
                          {(v === 'pc' || v === 'phone') && !r[v] ? 'Confirm deletion' : labels[v]}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
              </article>
            ))}
          </div>
        )}
        <p>
          {count} selected · {plan.rows.length - count} deferred
        </p>
        {error && <p role="alert">{error}</p>}
        <div className="flex flex-wrap items-center gap-4">
          <button autoFocus type="button" onClick={defer}>
            Review later
          </button>
          <button
            type="button"
            onClick={() => {
              setSelected({});
              defer();
            }}
          >
            Cancel
          </button>
          {summary && (
            <button type="button" onClick={() => setSummary(false)}>
              Back
            </button>
          )}
          <button
            type="button"
            className="rounded-lg bg-indigo-700 px-4 py-2 text-white disabled:opacity-50"
            disabled={!count || deciding}
            onClick={() => {
              if (!summary && expanded) {
                setSummary(true);
                return;
              }
              try {
                reviews.approve(plan, selected);
              } catch (e) {
                setError(String(e));
              }
            }}
          >
            {deciding ? 'Preparing…' : summary || !expanded ? 'Apply changes' : 'Review selection'}
          </button>
        </div>
      </section>
    </div>
  );
}
export function ReviewSurface() {
  const view = useView();
  return view.plan
    ? createPortal(
        <Review key={view.plan.id} plan={view.plan} at={view.at} deciding={view.deciding} />,
        document.body,
      )
    : null;
}
