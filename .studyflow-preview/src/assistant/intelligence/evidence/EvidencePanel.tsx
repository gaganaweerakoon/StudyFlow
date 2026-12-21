import { useState, useId, useLayoutEffect, useRef } from 'react';
import { choice, emptyReview, explain, identity, type Material, type Mode, type Review, type selectEvidence } from './index';

interface Props {
  materials: readonly Material[];
  review: Review;
  change(next: Review): void;
  topic: string;
  result: ReturnType<typeof selectEvidence>;
}

export function EvidencePanel({ materials, review, change, topic, result }: Props) {
  const prefix = useId();
  const { pins, suggestions, others, label } = result;
  const answer = explain(pins, review.mode, topic);
  const gaps = [...result.gaps, ...answer.gaps];
  const [pageNumber, setPageNumber] = useState(1);
  const pageSize = 12;
  const count = Math.ceil(others.length / pageSize);
  const current = Math.min(pageNumber, Math.max(count, 1));
  const pages = [...pins, ...suggestions, ...others.slice((current-1)*pageSize, current*pageSize)];
  const target = (page: typeof pages[number]) => prefix + '-' + pages.indexOf(page);
  const selected = new Set(review.documents.map(d => d.id));

  return <section aria-label="Passage review" style={{ minWidth: 0, maxWidth: '100%', overflowWrap: 'anywhere' }}>
    <h3>Check evidence offline</h3>
    <p>Pin passages to inspect exact quotes. Ask about this source in chat to return here. Nothing is sent online.</p>
    <label>Open a source
      <select value="" style={{ maxWidth: '100%' }} onChange={event => {
        const source = materials.find(m => m.id === event.target.value);
        if (source) change({ ...review, documents: [...review.documents, choice(source)] });
      }}>
        <option value="">Choose a note</option>
        {materials.map(m => <option key={m.id} value={m.id} disabled={selected.has(m.id)}>
          {m.title} · {m.id}
        </option>)}
      </select>
    </label>
    <label>Explanation mode
      <select value={review.mode} onChange={e => change({ ...review, mode: e.target.value as Mode })}>
        <option value="source">Source only</option>
        <option value="derivation">Checked derivation</option>
        <option value="broader">Broader explanation</option>
      </select>
    </label>
    {review.documents.length > 0 && <button type="button" onClick={() => change(emptyReview())}>Clear sources</button>}
    <p>{pins.length} pinned · {suggestions.length} topic suggestions. Only pinned pages support claims.</p>
    {!suggestions.length && !!others.length && <p>No matching suggestions. Choose a page manually.</p>}
    {count > 1 && <div className="pip-evidence-pagination">
      <button type="button" disabled={current===1} onClick={()=>setPageNumber(current-1)}>Previous</button>
      <label>Manual pages <select value={current} onChange={e=>setPageNumber(Number(e.target.value))}>
        {Array.from({length:count},(_,i)=><option key={i} value={i+1}>{i+1} of {count}</option>)}
      </select></label>
      <button type="button" disabled={current===count} onClick={()=>setPageNumber(current+1)}>Next</button>
    </div>}
    <div className="st-excerpts">
      {pages.map(page => {
        const id = identity(page.key);
        const pinned = page.ref.origin === 'pin';
        return <div key={id} style={{ minWidth: 0 }}>
          <label>
            <input type="checkbox" checked={pinned} disabled={!pinned && pins.length >= 5}
              onChange={() => change({ ...review, pins: pinned
                ? review.pins.filter(p => p !== id) : [...review.pins, id] })} />
            {pinned ? 'Pinned' : suggestions.includes(page) ? 'Suggested' : 'Manual'} · {label(page.key)}
            {' · '}{page.text.slice(0, 100)}
          </label>
          <details id={target(page)} tabIndex={-1}>
            <summary>View passage · {page.key.id} · revision {page.key.revision}</summary>
            <small>UTF-8 bytes [{page.ref.start}, {page.ref.end}) · {page.extractionVersion}</small>
            <p style={{ whiteSpace: 'pre-wrap' }}>{page.text}</p>
          </details>
        </div>;
      })}
    </div>
    <div role="status">
      {gaps.length > 0 && <><strong>Missing or unresolved evidence</strong>
        <ul>{gaps.map((gap, i) => <li key={i}>{gap}</li>)}</ul></>}
    </div>
    {review.mode === 'broader' && <aside><strong>Background · outside the sources</strong>
      <p>{/\bforce\b|බලය/iu.test(topic)
        ? 'Net force describes how motion changes. Compare the directions of the forces before adding them.'
        : 'Compare the author, edition and units of each passage before drawing a conclusion.'}</p>
    </aside>}
    {!!pins.length && <p>For a lesson or flashcards, close this review and open Study Tools. Your pins stay selected.</p>}
    {answer.claims.map((claim, i) => <div key={i}>
      <blockquote style={{ marginInline: 0, whiteSpace: 'pre-wrap' }}>{claim.text}</blockquote>
      {claim.pages.map(page => <button type="button" key={identity(page.key)}
        aria-controls={target(page)} onClick={() => {
          const el = document.getElementById(target(page)) as HTMLDetailsElement | null;
          if (el) { el.open = true; el.focus(); el.scrollIntoView({ block: 'nearest' }); }
        }}>Inspect {label(page.key)}</button>)}
    </div>)}
  </section>;
}

export function EvidenceDialog({ close, edit, ...props }: Props & { close(): void; edit(value: string): void }) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const el = ref.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return <dialog className="pip-evidence" ref={ref} aria-label="Review evidence" onCancel={close}
    style={{ width: 'min(38rem,94vw)', maxHeight: '85dvh', margin: 'auto', padding: '1rem',
      overflow: 'auto', background: 'var(--bg-elevated)', color: 'var(--text-primary)', borderRadius: 16 }}>
    <header><strong>Local sources</strong><button type="button" onClick={close}>Close review</button></header>
    <label>Topic <input type="search" style={{ maxWidth: '100%' }} value={props.topic} onChange={e => edit(e.target.value)} /></label>
    <EvidencePanel {...props} />
  </dialog>;
}
