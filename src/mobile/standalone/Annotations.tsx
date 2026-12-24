import { useEffect, useState, useRef } from 'react';
import { MessageSquarePlus, X, Trash2, Copy } from 'lucide-react';
import { Button } from '../../components/ui/button';
type Comment = { page: string; target: string; note: string; id: string };
const key = 'studyflow.interface.comments.v1';
export function Annotations({ page }: { page: string }) {
  const [items, set] = useState<Comment[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(key) || '[]');
    } catch {
      return [];
    }
  });
  const [mode, show] = useState<'closed' | 'select' | 'dialog'>('closed');
  const [target, choose] = useState('');
  const [message, report] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const [text, write] = useState('');
  function close() {
    show('closed');
    report('');
    choose('');
    write('');
    launcher.current?.focus();
  }
  function store(next: Comment[]) {
    try {
      localStorage.setItem(key, JSON.stringify(next));
      set(next);
      report('');
      return true;
    } catch {
      report('Could not save. Check browser storage.');
      return false;
    }
  }
  useEffect(() => {
    if (mode === 'dialog') {
      dialog.current?.showModal();
      return;
    }
    if (mode !== 'select') return;
    const marker = document.createElement('div');
    marker.className = 'sf-outline';
    document.body.appendChild(marker);
    function element(e: MouseEvent) {
      if (!(e.target instanceof Element) || e.target.closest('.sf-select'))
        return;
      return e.target.closest(
        'button, a, input, textarea, h1, h2, label, p, [data-slot=card], section, nav, header, main',
      );
    }
    function hover(e: MouseEvent) {
      const box = element(e)?.getBoundingClientRect();
      marker.hidden = !box;
      if (box)
        Object.assign(marker.style, {
          top: box.top + 'px',
          left: box.left + 'px',
          width: box.width + 'px',
          height: box.height + 'px',
        });
    }
    function select(e: MouseEvent) {
      const el = element(e);
      if (!el) return;
      e.preventDefault();
      e.stopPropagation();
      choose(
        (
          el.getAttribute('aria-label') ||
          el.getAttribute('title') ||
          el.textContent ||
          el.tagName
        )
          .trim()
          .replace(/\s+/g, ' ')
          .slice(0, 80),
      );
      show('dialog');
    }
    function escape(e: KeyboardEvent) {
      if (e.key === 'Escape') close();
    }
    document.addEventListener('mousemove', hover, true);
    document.addEventListener('click', select, true);
    document.addEventListener('keydown', escape);
    return () => {
      marker.remove();
      document.removeEventListener('mousemove', hover, true);
      document.removeEventListener('click', select, true);
      document.removeEventListener('keydown', escape);
    };
  }, [mode]);
  return (
    <>
      <button
        className="sf-icon"
        aria-label="Annotate interface"
        title="Annotate interface"
        ref={launcher}
        onClick={() => show('dialog')}
      >
        <MessageSquarePlus />
        {items.length > 0 && <i />}
      </button>
      {mode === 'select' && (
        <div className="sf-select" role="status">
          Choose an element to annotate
          <button aria-label="Cancel" onClick={close}>
            <X />
          </button>
        </div>
      )}
      {mode === 'dialog' && (
        <dialog
          ref={dialog}
          className="sf-comments"
          aria-label="Interface annotations"
          onCancel={close}
        >
          <div className="sf-line">
            <h2>Annotations</h2>
            <button
              className="sf-icon"
              aria-label="Close annotations"
              onClick={close}
            >
              <X />
            </button>
          </div>
          <p>Saved in this browser. Copy feedback to share it in chat.</p>
          {target ? (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (
                  text.trim() &&
                  store([
                    {
                      page,
                      target,
                      note: text.trim(),
                      id: crypto.randomUUID(),
                    },
                    ...items,
                  ])
                ) {
                  choose('');
                  write('');
                }
              }}
            >
              <strong>
                {page} · {target}
              </strong>
              <textarea
                autoFocus
                aria-label="Feedback"
                placeholder="What would you change?"
                value={text}
                onChange={(e) => write(e.target.value)}
                maxLength={2000}
              />
              <Button
                type="submit"
                className="sf-solid"
                disabled={!text.trim()}
              >
                Save annotation
              </Button>
            </form>
          ) : (
            <>
              <Button className="sf-solid" onClick={() => show('select')}>
                Select an element
              </Button>
              {items.length > 0 && (
                <button
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(
                        items
                          .map(
                            (i) => i.page + ' / ' + i.target + ' — ' + i.note,
                          )
                          .join('\n'),
                      );
                      report('Copied');
                    } catch {
                      report('Select the text below to copy it manually.');
                    }
                  }}
                >
                  <Copy />
                  Copy all
                </button>
              )}
              <span role="status">{message}</span>
              {items.map((i) => (
                <div key={i.id} className="sf-comment">
                  <button
                    className="sf-icon"
                    aria-label="Delete annotation"
                    onClick={() => store(items.filter((v) => v !== i))}
                  >
                    <Trash2 />
                  </button>
                  <b>
                    {i.page} · {i.target}
                  </b>
                  <div>{i.note}</div>
                </div>
              ))}
            </>
          )}
          {target && message && <p role="alert">{message}</p>}
        </dialog>
      )}
    </>
  );
}
