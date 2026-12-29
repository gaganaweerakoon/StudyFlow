import { LibraryBar, LibraryRow } from './WorkspaceUI';
import { Card } from '../../components/ui/card';
import { NotebookPen, Paperclip, Folder, Pencil, PenLine, Eye, Sigma, FilePenLine, Save } from 'lucide-react';
import { Picker } from './Picker';
import { useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import math from 'remark-math';
import katex from 'rehype-katex';
import 'katex/dist/katex.min.css';
import { allowed, MAX_ATTACHMENT_BYTES } from './storage';
import { removeAttachment } from './files';
import { id, put, type Note, type Stroke, type Asset } from './model';
import { usePhone, List, SubjectName, SubjectSelect, Search } from './shared';
import type { PdfDocument } from '../../notes/pdf';

export function Paper({
  asset,
  visible = true,
  ink,
  change,
}: {
  asset?: Asset;
  visible?: boolean;
  ink: Stroke[];
  change?: (ink: Stroke[]) => void;
}) {
  const [page, turn] = useState(1),
    [count, pages] = useState(1),
    [zoom, scale] = useState(1);
  const [tool, choose] = useState(change && !asset ? 'Pen' : 'Pan'),
    [current, draw] = useState<Stroke>();
  const [status, report] = useState(asset ? 'Opening PDF…' : '');
  const canvas = useRef<HTMLCanvasElement>(null);
  const [ratio, size] = useState(0.77);
  const file = asset?.file;
  const [opened, setOpened] = useState<{ file: Blob; doc: PdfDocument }>();
  useEffect(() => {
    turn(1);
    pages(1);
    scale(1);
  }, [file]);
  useEffect(() => {
    // A reader stays mounted behind its editor. Keep its position, but never
    // retain a second PDF worker and page buffer behind the active document.
    setOpened(undefined);
    if (!file || !visible) return;
    let closed = false;
    let loading: { promise: Promise<PdfDocument>; destroy(): Promise<void> } | undefined;
    const release = () => {
      void loading?.destroy().catch(() => {});
      loading = undefined;
    };

    draw(undefined);
    report('Opening PDF…');
    async function open(source: Blob) {
      const api = await import('../../vendor/pdf.min.mjs');
      if (closed) return;
      api.GlobalWorkerOptions.workerSrc = import.meta.env.BASE_URL + 'pdfjs/pdf.worker.min.mjs';
      const data = new Uint8Array(await source.arrayBuffer());
      if (closed) return;
      const task = api.getDocument({ data, isEvalSupported: false });
      loading = task;
      const doc = await task.promise;
      if (closed) return;
      pages(doc.numPages);
      setOpened({ file: source, doc });
    }
    open(file).catch(() => {
      release();
      if (!closed) report('Cannot display this PDF. Try an unlocked file.');
    });
    return () => {
      closed = true;
      release();
    };
  }, [file, visible]);
  useEffect(() => {
    const surface = canvas.current;
    if (!visible || !opened || opened.file !== file || !surface) return;
    let cancelled = false;
    let render: { cancel(): void } | undefined;
    report('Opening PDF…');
    draw(undefined);
    opened.doc
      .getPage(page)
      .then(async (sheet) => {
        if (cancelled) return;
        const unit = sheet.getViewport({ scale: 1 });
        const viewport = sheet.getViewport({ scale: Math.min(1400 / unit.width, 2000 / unit.height) });
        surface.width = viewport.width;
        surface.height = viewport.height;
        size(viewport.width / viewport.height);
        const task = sheet.render({ canvasContext: surface.getContext('2d'), viewport });
        render = task;
        try {
          await task.promise;
        } finally {
          // PDF.js defers cleanup if another render of this page is pending.
          (sheet as typeof sheet & { cleanup(): boolean }).cleanup();
        }
        if (!cancelled) report('');
      })
      .catch(() => {
        if (!cancelled) report('Cannot display this PDF. Try an unlocked file.');
      });
    return () => {
      cancelled = true;
      render?.cancel();
      surface.width = surface.height = 0;
    };
  }, [file, opened, page, visible]);
  const point = (e: React.PointerEvent<SVGSVGElement>): [number, number] => {
    const r = e.currentTarget.getBoundingClientRect();
    return [
      Math.max(0, ((e.clientX - r.left) / r.width) * 1000),
      Math.max(0, (((e.clientY - r.top) / r.width) * 1000) / ratio),
    ];
  };
  return (
    <>
      {asset && (
        <div className="row">
          <button disabled={page <= 1} onClick={() => turn(page - 1)}>
            Prev
          </button>
          <small className="grow">
            {page} / {count}
          </small>
          <button disabled={page >= count} onClick={() => turn(page + 1)}>
            Next
          </button>
        </div>
      )}
      {change && (
        <div className="wrap">
          {['Pan', 'Pen', 'Highlight'].map((t) => (
            <button key={t} aria-pressed={tool === t} onClick={() => choose(t)}>
              {t}
            </button>
          ))}
          <button
            disabled={!ink.some((s) => s.page === page)}
            onClick={() => {
              const last = ink.map((s) => s.page).lastIndexOf(page);
              change(ink.filter((_, i) => i !== last));
            }}
          >
            Undo
          </button>
        </div>
      )}
      <div className="row">
        <button aria-label="Zoom out" disabled={zoom <= 1} onClick={() => scale(zoom - 0.5)}>
          −
        </button>
        <span className="grow">{zoom * 100}%</span>
        <button aria-label="Zoom in" disabled={zoom >= 3} onClick={() => scale(zoom + 0.5)}>
          +
        </button>
      </div>
      {status && <p role="status">{status}</p>}
      <div className="paper" hidden={!!status}>
        <div
          style={{
            width: zoom * 100 + '%',
            aspectRatio: ratio,
            position: 'relative',
            background: 'white',
          }}
        >
          {asset && <canvas ref={canvas} />}
          <svg
            aria-label={asset ? 'Page annotations' : 'Drawing'}
            viewBox={'0 0 1000 ' + 1000 / ratio}
            style={{ touchAction: tool === 'Pan' ? 'auto' : 'none' }}
            onPointerDown={(e) => {
              if (!e.isPrimary || tool === 'Pan' || !change) return;
              e.currentTarget.setPointerCapture(e.pointerId);
              draw({
                page,
                color: tool === 'Pen' ? '#3730a3' : '#facc15',
                width: tool === 'Pen' ? 6 : 45,
                points: [point(e)],
              });
            }}
            onPointerMove={(e) => {
              if (current && e.isPrimary) draw({ ...current, points: [...current.points, point(e)] });
            }}
            onPointerCancel={() => draw(undefined)}
            onPointerUp={(e) => {
              if (current && e.isPrimary && change) {
                change([...ink, { ...current, points: [...current.points, point(e)] }]);
                draw(undefined);
              }
            }}
          >
            {(current ? [...ink, current] : ink).map(
              (s, i) =>
                s.page === page && (
                  <polyline
                    key={i}
                    points={s.points.join(' ')}
                    fill="none"
                    stroke={s.color}
                    strokeWidth={s.width}
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    opacity={s.width > 10 ? 0.45 : 1}
                  />
                ),
            )}
          </svg>
        </div>
      </div>
    </>
  );
}
function Attachment({
  a,
  edit,
  annotate,
  visible,
}: {
  annotate?: (ink: Stroke[]) => void;
  visible: boolean;
  a: Asset;
  edit?: (a?: Asset) => void;
}) {
  const [url, set] = useState(''),
    [text, read] = useState('');
  useEffect(() => {
    if (!visible || a.file.type === 'application/pdf') return;
    let active = true;
    const u = URL.createObjectURL(a.file);
    set(u);
    if (a.file.type === 'text/plain')
      void a.file.text().then((value) => {
        if (active) read(value);
      });
    return () => {
      active = false;
      URL.revokeObjectURL(u);
    };
  }, [a.file, visible]);
  return (
    <section>
      <strong>{a.name}</strong>
      {a.file.type === 'application/pdf' ? (
        <Paper
          visible={visible}
          asset={a}
          ink={a.ink}
          change={edit ? (ink) => edit({ ...a, ink }) : annotate}
        />
      ) : a.file.type === 'text/plain' ? (
        <p className="answer">{text}</p>
      ) : (
        <img src={url} alt={a.name} />
      )}
      {edit && (
        <button
          onClick={() => {
            if (confirm('Remove this attachment?')) edit();
          }}
        >
          Remove attachment
        </button>
      )}
    </section>
  );
}
export function Body({ n }: { n: Note }) {
  return (
    <article className="note-markdown">
      <Markdown
        remarkPlugins={[math]}
        rehypePlugins={[katex]}
        components={{
          a: ({ href, children }) => {
            if (!href || !/^https?:\/\//i.test(href)) return <>{children}</>;
            try {
              const url = new URL(href);
              return <a href={url.href} target="_blank" rel="noopener noreferrer"
                style={{ textDecoration: 'underline', overflowWrap: 'anywhere' }}>{children}</a>;
            } catch {
              return <>{children}</>;
            }
          },
        }}
        allowedElements={[
          'a',
          'p',
          'h1',
          'h2',
          'h3',
          'h4',
          'ul',
          'ol',
          'li',
          'strong',
          'em',
          'code',
          'pre',
          'span',
          'br',
          'blockquote',
          'hr',
          'math',
          'semantics',
          'mrow',
          'mi',
          'mo',
          'mn',
          'msup',
          'mfrac',
          'annotation',
          'svg',
          'path',
        ]}
        unwrapDisallowed
      >
        {n.body}
      </Markdown>
    </article>
  );
}
export default function Notes({ visible = true }: { visible?: boolean }) {
  const { entry, go, data, save, commit, back } = usePhone();
  const [q, set] = useState(''),
    [folder, filter] = useState('');
  const [preview, toggle] = useState(false),
    [drawing, pad] = useState(false),
    [error, report] = useState('');
  const body = useRef<HTMLTextAreaElement>(null);
  const drawingToggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (drawing) drawingToggle.current?.scrollIntoView({ block: 'start' });
  }, [drawing]);
  const old = data.notes.find((n) => n.id === entry.id);
  function open(n?: Note) {
    if (data.draft && data.draft.id === n?.id) {
      go('Note');
      return;
    }
    if (data.draft) {
      if (!confirm('Replace your current unsaved draft?')) return;
    }
    save({
      draft: n || { id: id(), title: '', subject: '', body: '', folder: '', assets: [], ink: [] },
    });
    go('Note');
  }
  const resume = old && data.draft?.id === old.id;
  const updateInk = (next: Note) => save({ notes: put(data.notes, next) });
  if (entry.page === 'Read' && old)
    return (
      <>
        <Card className="study-detail">
          <h2>{old.title}</h2>
          {old.folder && <small className="study-folder"><Folder /> {old.folder}</small>}
          <SubjectName value={old.subject} />
          <div className="row">
            <button className="primary grow" onClick={() => open(old)}>
              <Pencil />
              {resume ? 'Resume draft' : 'Edit note'}
            </button>
            {!resume && (
              <button
                className="grow"
                ref={drawingToggle}
                aria-expanded={drawing}
                onClick={() => pad(!drawing)}
              >
                <PenLine /> {drawing ? 'Done annotating' : 'Annotate'}
              </button>
            )}
          </div>
        </Card>
        {drawing && !resume && <Paper ink={old.ink} change={(ink) => updateInk({ ...old, ink })} />}
        {old.body && (
          <Card>
            <Body n={old} />
          </Card>
        )}
        {!drawing && old.ink.length > 0 && <Paper ink={old.ink} />}
        {old.assets.map((a) => (
          <Attachment
            visible={visible}
            key={a.id}
            a={a}
            annotate={
              resume
                ? undefined
                : (ink) =>
                    updateInk({
                      ...old,
                      assets: old.assets.map((v) => (v.id === a.id ? { ...v, ink } : v)),
                    })
            }
          />
        ))}
        <button
          className="danger"
          onClick={() => {
            if (confirm('Delete this note and its attachments?')) {
              save({
                notes: data.notes.filter((n) => n !== old),
                draft: data.draft?.id === old.id ? null : data.draft,
              });
              back();
            }
          }}
        >
          Delete note
        </button>
      </>
    );
  const n = data.draft;
  if (entry.page === 'Note' && n) {
    const patch = (p: Partial<Note>) => save({ draft: { ...n, ...p } });
    return (
      <>
        <Card>
          <label>
            Note title
            <input value={n.title} onChange={(e) => patch({ title: e.target.value })} />
          </label>
          <div className="row study-note-tools">
            <button onClick={() => toggle(!preview)}>{preview ? <Pencil /> : <Eye />}{preview ? 'Edit' : 'Preview'}</button>
            {!preview && (
              <button
                onClick={() => {
                  const t = body.current!;
                  const a = t.selectionStart;
                  patch({
                    body:
                      n.body.slice(0, a) +
                      '$' +
                      n.body.slice(a, t.selectionEnd) +
                      '$' +
                      n.body.slice(t.selectionEnd),
                  });
                  requestAnimationFrame(() => {
                    t.focus();
                    t.setSelectionRange(a + 1, a + 1);
                  });
                }}
              >
                <Sigma /> Equation
              </button>
            )}
          </div>
          {preview ? (
            <Body n={n} />
          ) : (
            <label>
              Markdown · use $x²$ for math
              <textarea
                className="writing"
                placeholder="Start writing…"
                ref={body}
                value={n.body}
                onChange={(e) => patch({ body: e.target.value })}
              />
            </label>
          )}
        </Card>
        <Card>
          <label>
            Folder
            <input value={n.folder} onChange={(e) => patch({ folder: e.target.value })} />
          </label>
          <SubjectSelect value={n.subject} onChange={(subject) => patch({ subject })} />
        </Card>
        <button ref={drawingToggle} aria-expanded={drawing} onClick={() => pad(!drawing)}>
          {drawing ? 'Close drawing' : 'Drawing'}
        </button>
        {drawing && <Paper ink={n.ink} change={(ink) => patch({ ink })} />}
        <label>
          Attach a PDF, image or text file
          <input
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp,text/plain"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = '';
              if (!file) return;
              if (!file.size || !allowed.test(file.type) || file.size > MAX_ATTACHMENT_BYTES) {
                report('Choose a non-empty supported file up to 20 MiB.');
                return;
              }
              report('');
              patch({ assets: [...n.assets, { id: id(), file, name: file.name, ink: [] }] });
            }}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        {n.assets.map((a) => (
          <Attachment
            visible={visible}
            key={a.id}
            a={a}
            edit={(v) => patch(v ? { assets: put(n.assets, v) } : removeAttachment(n, a))}
          />
        ))}
        <button
          className="danger"
          onClick={async () => {
            if (confirm('Discard this draft?') && (await commit(data, { draft: null }))) back();
          }}
        >
          Discard draft
        </button>
        <div className="save">
          <button
            className="primary"
            onClick={async () => {
              if (
                await commit(data, {
                  notes: put(data.notes, { ...n, title: n.title.trim() || 'Untitled' }),
                  draft: null,
                })
              )
                back();
            }}
          >
            <Save /> Save note
          </button>
        </div>
      </>
    );
  }
  return (
    <>
      <LibraryBar tool="Notes" label="Library" count={data.notes.length} add="New note" open={() => open()} />
      {n && <button className="study-draft" onClick={() => go('Note')}><FilePenLine /> Resume draft · {n.title || 'Untitled'}</button>}
      <div className="ws-pair">
        <Search label="Search notes" value={q} set={set} />
        <Picker aria-label="Folder" value={folder} onValueChange={(picked) => filter(picked)}>
          <option value="">All folders</option>
          {[...new Set(data.notes.map((r) => r.folder).filter(Boolean))].map((f) => (
            <option key={f}>{f}</option>
          ))}
        </Picker>
      </div>
      <List
        empty={q || folder ? 'No matching notes.' : 'Create a note to save text, drawings or files.'}
        items={data.notes.filter(
          (r) =>
            (!folder || r.folder === folder) &&
            (!q || (r.title + ' ' + r.body).toLowerCase().includes(q.toLowerCase())),
        )}
        render={(r) => (
          <LibraryRow
            icon={r.assets.length ? Paperclip : NotebookPen}
            key={r.id}
            title={r.title || 'Untitled'}
            onClick={() => go('Read', r.id)}
          >
            {r.body.trim() && <small className="study-excerpt">{r.body.replace(/\[([^\]]*)\]\(https?:\/\/[^)]+\)/gi, '$1').slice(0, 220).replace(/^#+\s+/gm, '').replace(/\*\*/g, '')}</small>}
            <span className="study-meta">
              {r.folder && <small className="study-folder"><Folder />{r.folder}</small>}
              <SubjectName value={r.subject} />
            </span>
          </LibraryRow>
        )}
      />
    </>
  );
}
