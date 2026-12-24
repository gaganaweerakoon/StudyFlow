import { ArrowLeftRight, X } from 'lucide-react';
import { SyncRow, rowTitle } from './SyncRow';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';
import { invoke } from '@tauri-apps/api/core';
import { reviews } from './desktopExchange';
import type { Choices, Plan, Row } from './protocol';
import { FirstSyncSummary, firstSyncAdditions } from './FirstSyncSummary';

const labels = { pc: 'Keep Windows', phone: 'Keep phone', both: 'Keep both', merge: 'Merge fields' };
const hasFiles = (r: Row) =>
  [r.pc, r.phone].some((row) => row && 'assets' in row && Array.isArray(row.assets) && row.assets.length);
const trigger = 'studyflow-open-review';
const useView = () => useSyncExternalStore(reviews.subscribe, reviews.read);
export function SyncStatus() {
  const v = useView();
  return (
    <div className="sf-sync-status" aria-live="polite">
      <p>
        <b>{v.state==='live'?'Live sync is on':v.state==='paused'?'Sync paused':v.state==='offline'?'Waiting for phone':v.state==='interrupted'?'Reconnecting…':v.state.replaceAll('-', ' ')}</b> {v.message}
      </p>
      {v.plan && (
        <button type="button" onClick={() => window.dispatchEvent(new Event(trigger))}>
          Review {v.plan.rows.length} changes
        </button>
      )}
      <button type="button" className="sf-pause" onClick={() => reviews.pause(v.state !== 'paused')}>
        {v.state === 'paused' ? 'Resume sync' : 'Pause sync'}
      </button>
    </div>
  );
}
function details(row: Row) {
  const pc = row.pc as Record<string, unknown> | null,
    phone = row.phone as Record<string, unknown> | null;
  const format = (value: unknown) =>
    value === undefined ? '—' : typeof value === 'string' ? value : JSON.stringify(value, null, 2);
  return [...new Set([...Object.keys(pc ?? {}), ...Object.keys(phone ?? {})])]
    .filter((k) => format(pc?.[k]) !== format(phone?.[k]))
    .map((k) => (
      <div key={k} className="sf-field">
        <strong>{k}</strong>
        <div className="sf-sides">
          {[pc, phone].map((v, i) => (
            <div className="min-w-0" key={i}>
              <small>{i ? 'Phone' : 'Windows'}</small>
              <pre >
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
  const [showDetails, setShowDetails] = useState(false);
  const first = !showDetails && Object.keys(firstSyncAdditions(plan).choices).length > 0;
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
  const sheet=useRef<HTMLDialogElement>(null);
  const list=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    const el=sheet.current;
    if(open&&el){
      el.showModal();
      el.querySelector<HTMLElement>('h2')?.focus({preventScroll:true});
    }
    return ()=>el?.close();
  },[open]);
  useEffect(()=>{list.current?.scrollTo(0,0)},[filter,summary]);
  const count = Object.keys(selected).length;
  const defer = () => {
    setOpen(false);
    setSummary(false);
  };
  if (!open)
    return (
      <button
        className="sf-reopen"
        onClick={() => setOpen(true)}
      >
        Review sync ({plan.rows.length})
      </button>
    );
  const visible = plan.rows.filter((r) =>
    summary ? selected[r.id] : !filter || r.kind === filter || (filter === 'files' && hasFiles(r)),
  );
  return (
    <dialog ref={sheet} className="sf-review" aria-label={first?'Import study data':'Review workspace changes'}
      onCancel={e=>{e.preventDefault();defer()}}>
        {first ? <FirstSyncSummary plan={plan} busy={deciding} error={error} defer={defer}
          details={()=>setShowDetails(true)} apply={choices=>{
            try { reviews.approve(plan,choices); } catch(e) { setError(String(e)); }
          }}/> : <>
        <div className="sf-review-heading">
          <span className="sf-pair-icon"><ArrowLeftRight size={20}/></span>
          <div><h2 tabIndex={-1}>{summary ? 'Confirm selected changes' : 'Review workspace changes'}</h2>
            <p>{names.pc} ↔ {names.phone} · {at ? 'Last sync '+new Date(at).toLocaleString() : 'Pending changes'}</p>
          </div>
          <button aria-label="Close review" onClick={defer}><X size={18}/></button>
        </div>
        <div className="sf-toolbar">
        <b>{count} selected · {plan.rows.length-count} deferred</b>
        {!summary && (
          <label>
            Show{' '}
            <select disabled={deciding} value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="">All ({plan.rows.length})</option>
              {['add', 'edit', 'move', 'delete', 'conflict', 'files', 'unsupported'].map((k) => (
                <option key={k} value={k}>
                  {k} ({plan.rows.filter((r) => (k === 'files' ? hasFiles(r) : r.kind === k)).length})
                </option>
              ))}
            </select>
          </label>
        )}
        </div>
        <div className="sf-review-list" ref={list}>
          {!visible.length && <p role="status">No changes match this filter.</p>}
          {visible.map((r) => (
            <article key={r.id}>
              {summary?<h3>{rowTitle(r,selected[r.id])}</h3>:<>
                <SyncRow row={r}/>
                <details><summary>Compare fields</summary>
                  <small>{r.key}</small>{details(r)}
                </details>
              </>}
              {summary ? (
                <strong>{((selected[r.id] === 'pc' && !r.pc) || (selected[r.id] === 'phone' && !r.phone))
                  ? 'Confirm deletion' : labels[selected[r.id]]}</strong>
              ) : (
                <label>
                  Decision{' '}
                  <select
                    aria-label={'Decision for ' + r.key}
                    value={selected[r.id] ?? ''}
                    disabled={deciding||r.kind==='unsupported'}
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

        {error && <p role="alert">{error}</p>}
        <div className="sf-controls sf-review-actions">
          <button type="button" onClick={defer}>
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
            className="sf-cta"
            disabled={!count || deciding}
            onClick={() => {
              if (!summary) {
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
            {deciding ? 'Preparing…' : summary ? 'Approve selected changes' : 'Review selection'}
          </button>
        </div>
      </>}
    </dialog>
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
