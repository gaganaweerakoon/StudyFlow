import { useId, useLayoutEffect, useRef } from 'react';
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
  const pages = [...pins, ...suggestions, ...others];
  const targets = new Map(pages.map((page, index) => [identity(page.key), prefix + '-' + index] as const));
  const target = (page: typeof pages[number]) => targets.get(identity(page.key))!;
  const citations = answer.claims.flatMap(claim => claim.pages);
  const selected = new Set(review.documents.map(d => d.id));

  return <section aria-label="Passage review" style={{ minWidth: 0, maxWidth: '100%', overflowWrap: 'anywhere' }}>
    <h3>Check evidence offline</h3>
    <p>Open a source, then pin passages. Type /evidence in chat to revisit this selection.</p>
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
    <div className="st-excerpts">
      {pages.map(page => {
        const id = identity(page.key);
        const pinned = page.ref.origin === 'pin';
        const citation = citations.find(p => identity(p.key) === id);
        const offset = citation && citation.text !== page.text ? page.text.indexOf(citation.text) : -1;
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
            <p style={{ whiteSpace: 'pre-wrap' }}>{citation && offset >= 0
              ? <>{page.text.slice(0, offset)}<mark>{citation.text}</mark>{page.text.slice(offset + citation.text.length)}</>
              : page.text}</p>
          </details>
        </div>;
      })}
    </div>
    <div role="status">
      {gaps.length > 0 && <><strong>Missing or unresolved evidence</strong>
        <ul>{gaps.map((gap, i) => <li key={i}>{gap}</li>)}</ul></>}
    </div>
    {review.mode === 'broader' && <aside><strong>Background · outside the sources</strong>
      <p>{/\b(?:force|balaya)\b|බලය/iu.test(topic)
        ? 'Net force describes how motion changes. Compare the directions of the forces before adding them.'
        : 'Compare the author, edition and units of each passage before drawing a conclusion.'}</p>
    </aside>}
    {answer.claims.map((claim, i) => <div key={i}>
      {claim.pages.length > 1
        ? <p><strong>Checked derivation</strong> · {claim.text}</p>
        : <><strong>Source quotation</strong>
          <blockquote style={{ marginInline: 0, whiteSpace: 'pre-wrap' }}>{claim.text}</blockquote></>}
      {claim.pages.map(page => <button type="button" key={identity(page.key)}
        aria-controls={target(page)} onClick={() => {
          const el = document.getElementById(target(page)) as HTMLDetailsElement | null;
          if (el) {
            el.open = true;
            el.focus();
            (el.querySelector('mark') ?? el).scrollIntoView({ block: 'nearest' });
          }
        }}>Inspect {label(page.key)} · UTF-8 bytes [{page.ref.start}, {page.ref.end})</button>)}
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
  return <dialog ref={ref} aria-label="Review evidence" onCancel={close}
    style={{ width: 'min(38rem,94vw)', maxHeight: '85dvh', margin: 'auto', padding: '1rem',
      overflow: 'auto', background: 'var(--bg-elevated)', color: 'var(--text-primary)', borderRadius: 16 }}>
    <button type="button" onClick={close}>Close review</button>
    <label>Topic <input style={{ maxWidth: '100%' }} value={props.topic} onChange={e => edit(e.target.value)} /></label>
    <EvidencePanel {...props} />
  </dialog>;
}
