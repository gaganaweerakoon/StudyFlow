import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { ArrowUp, Expand, Plus, ScanLine, Square, X, Sparkles } from 'lucide-react';
import AssistantMarkdown from './AssistantMarkdown';
import { draftLimit, type Intent, type PipAction, type PipView } from './window/protocol';
import './pipWindow.css';

type Signal = PipView | { client: string; reset: true } | { client: string; alive: true };
const dispatch = (action: PipAction) => invoke<void>('pip_action', { action });

export function PipWindow() {
  const [view, setView] = useState<PipView>();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const [zoom, setZoom] = useState('');
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const follow = useRef(true);
  const current = useRef<PipView | undefined>(undefined);
  const outgoing = useRef(0);
  const edit = useRef<string | undefined>(undefined);
  const pending = useRef<Extract<Intent, { type: 'send' }> | undefined>(undefined);
  const dialog = useRef<HTMLDialogElement>(null);

  function act(intent: Intent) {
    const v = current.current;
    if (!v || outgoing.current > v.seq) return;
    void dispatch({
      ...intent,
      client: v.client,
      session: v.session,
      revision: v.revision,
      seq: ++outgoing.current,
    }).catch(() => {
      if (current.current !== v) return;
      outgoing.current = v.seq;
      pending.current = undefined;
      edit.current = undefined;
      setDraft(v.draft);
      setError('Could not reach StudyFlow. Try again.');
    });
  }
  useEffect(() => {
    let live = true;
    let client = crypto.randomUUID();
    let started = Date.now();
    let heard = Date.now();
    function ready() {
      if (!live) return;
      void dispatch({
        type: 'ready',
        client,
        started,
        owner: current.current?.owner,
        revision: current.current?.revision,
      }).catch(() => {
        if (live) setError('Waiting for StudyFlow…');
      });
    }
    function disconnect() {
      client = crypto.randomUUID();
      started = Math.max(Date.now(), started + 1);
      heard = Date.now();
      current.current = undefined;
      edit.current = undefined;
      pending.current = undefined;
      outgoing.current = 0;
      setDraft('');
      setView(undefined);
      setZoom('');
      setError('Reconnecting to StudyFlow…');
      ready();
    }
    const subscriptions = [
      listen<Signal>(
        'pip-view',
        ({ payload: v }) => {
          if (!live || !v || v.client !== client) return;
          if ('reset' in v) return disconnect();
          if ('alive' in v) {
            // A lost intent must not freeze the composer forever. Reconnect to
            // the owner's draft on timeout without replaying the lost action.
            if (outgoing.current === current.current?.seq) heard = Date.now();
            return;
          }
          const prev = current.current;
          if (prev && prev.owner !== v.owner) return disconnect();
          if (!Number.isSafeInteger(v.revision) || v.revision <= (prev?.revision ?? 0)) return;
          heard = Date.now();
          const changed = prev?.session !== v.session;
          const rejected = outgoing.current > v.seq;
          current.current = v;
          outgoing.current = v.seq;
          document.documentElement.dataset.theme = v.theme;
          document.documentElement.classList.toggle('dark', ['dark', 'midnight'].includes(v.theme));
          setView(v);
          setError(rejected ? 'Chat changed in StudyFlow. Check before trying again.' : '');
          if (changed || rejected || v.busy || v.locked || v.capturing) {
            edit.current = undefined;
            pending.current = undefined;
            setZoom('');
          }
          if (changed) follow.current = true;
          if (edit.current !== undefined && edit.current !== v.draft) {
            act({ type: 'draft', text: edit.current });
            return;
          }
          edit.current = undefined;
          setDraft(v.draft);
          const send = pending.current;
          pending.current = undefined;
          if (
            send &&
            send.text === v.draft &&
            JSON.stringify(send.files) === JSON.stringify(v.files.map((f) => f.id))
          )
            act(send);
        },
        { target: 'pip' },
      ),
      listen('pip-focus', () => input.current?.focus(), { target: 'pip' }),
    ];
    void Promise.all(subscriptions)
      .then(ready)
      .catch(() => setError('Reopen Pip to connect.'));
    const timer = window.setInterval(() => {
      if (Date.now() - heard > 6500) disconnect();
      else ready();
    }, 2000);
    return () => {
      live = false;
      window.clearInterval(timer);
      subscriptions.forEach((p) => void p.then((off) => off()).catch(() => {}));
    };
  }, []);
  const last = view?.messages.at(-1);
  useEffect(() => {
    if (list.current && follow.current) list.current.scrollTop = list.current.scrollHeight;
  }, [last?.id, last?.text]);
  useEffect(() => {
    if (!view?.busy) input.current?.focus();
  }, [view?.session, view?.busy, view?.files.length]);
  const selected = view?.files.find((f) => f.id === zoom)?.preview;
  useEffect(() => {
    if (selected) dialog.current?.showModal();
  }, [selected]);
  if (!view)
    return (
      <p role="status" className="p-4">
        {error || 'Connecting to StudyFlow…'}
      </p>
    );
  const blocked = view.busy || view.capturing || view.locked;
  const canSend =
    !blocked &&
    (!!draft.trim() || !!view.files.length) &&
    view.files.every((f) => view.filesAllowed && (!f.image || !!f.preview));
  function send() {
    if (!view || !canSend) return;
    const intent = { type: 'send' as const, text: draft, files: view.files.map((f) => f.id) };
    if (edit.current !== undefined) pending.current = intent;
    else act(intent);
  }
  return (
    <main className="quick-pip" data-motion={view.reduced ? 'reduced' : undefined}>
      <header>
        <Sparkles size={19} aria-hidden="true" />
        <strong>{view.name}</strong>
        <small>{view.temporary ? 'Temporary chat' : 'Study chat'}</small>
        <button
          title="New chat"
          aria-label="New chat"
          disabled={
            blocked ||
            !!draft ||
            !!view.files.length ||
            (!view.temporary && !view.messages.length && !view.openReply)
          }
          onClick={() => act({ type: 'new' })}
        >
          <Plus size={18} />
        </button>
        <button
          aria-label="Open in StudyFlow"
          title="Open in StudyFlow"
          onClick={() => act({ type: 'expand' })}
        >
          <Expand size={17} />
        </button>
      </header>
      <div
        className="quick-thread"
        ref={list}
        role="log"
        aria-label="Conversation"
        tabIndex={0}
        onScroll={(e) => {
          const el = e.currentTarget;
          follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 48;
        }}
      >
        {!view.messages.length && !view.openReply && !view.busy && (
          <section>
            {view.files.length ? (
              <>
                <h1>Ready to review</h1>
                <p>Check your selection below. Add a question or send the image on its own.</p>
              </>
            ) : view.supported && view.filesAllowed ? (
              <>
                <ScanLine size={30} />
                <h1>Ask about your screen</h1>
                <p>
                  {view.shortcut ? 'Press Alt + P' : 'Choose Capture'} and drag over a question. Press
                  Esc to cancel.
                </p>
              </>
            ) : (
              <>
                <h1>What are you studying?</h1>
                <p>Ask a question below or open StudyFlow for Study Tools.</p>
              </>
            )}
          </section>
        )}
        {view.messages.map((m) => (
          <article key={m.id} data-role={m.role} dir="auto">
            {m.role === 'user' ? (
              m.text
            ) : m.text ? (
              <div className="pip-markdown">
                <AssistantMarkdown
                  text={m.text}
                  busy={view.busy}
                  noteDiagrams={false}
                  diagrams={false}
                />
              </div>
            ) : view.busy ? (
              'Thinking…'
            ) : (
              ''
            )}
          </article>
        ))}
        {view.busy && (
          <p role="status">
            {view.review ? 'Check StudyFlow for review or wait for Pip…' : 'Pip is working…'}
          </p>
        )}
        {view.openReply && (
          <section>
            <p>This reply is available in your main chat.</p>
            <button className="quick-expand" onClick={() => act({ type: 'expand' })}>
              View this reply in StudyFlow <Expand size={15} />
            </button>
          </section>
        )}
      </div>
      <footer>
        {(error || view.notice) && <p role="status">{error || view.notice}</p>}
        {view.files.map((f) => (
          <div className="quick-file" key={f.id}>
            {f.preview && (
              <button aria-label="Enlarge preview" onClick={() => setZoom(f.id)}>
                <img alt="Selected screenshot or image" src={f.preview} />
              </button>
            )}
            <span title={f.name}>{f.name}</span>
            <button
              disabled={blocked}
              aria-label={'Remove ' + f.name}
              onClick={() => act({ type: 'remove', id: f.id })}
            >
              <X size={16} />
            </button>
          </div>
        ))}
        <textarea
          ref={input}
          rows={2}
          maxLength={draftLimit}
          aria-label="Message Pip"
          placeholder="Ask a question…"
          dir="auto"
          value={draft}
          disabled={blocked}
          onChange={(e) => {
            pending.current = undefined;
            edit.current = e.target.value;
            setDraft(e.target.value);
            act({ type: 'draft', text: e.target.value });
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
              e.preventDefault();
              if (!e.repeat) send();
            }
          }}
        />
        <div className="quick-row">
          {view.supported && (
            <button
              title={
                view.shortcut
                  ? 'Capture screen area (Alt + P)'
                  : 'Alt + P unavailable. Click to capture.'
              }
              aria-label={view.shortcut ? 'Capture (Alt + P)' : 'Capture'}
              aria-keyshortcuts={view.shortcut ? 'Alt+P' : undefined}
              onClick={() => act({ type: 'capture' })}
              disabled={blocked || !view.filesAllowed || view.files.some((f) => f.image)}
            >
              <ScanLine size={17} />
              Capture {view.shortcut && <kbd>Alt + P</kbd>}
            </button>
          )}
          {view.busy ? (
            <button aria-label="Stop" onClick={() => act({ type: 'stop' })}>
              <Square size={15} />
            </button>
          ) : (
            <button className="quick-send" aria-label="Send" disabled={!canSend} onClick={send}>
              <ArrowUp size={18} />
            </button>
          )}
        </div>
        {!view.filesAllowed ? (
          <small>Attachments are off in Pip privacy settings.</small>
        ) : (
          view.supported && !view.shortcut && <small>Alt + P unavailable. Use Capture instead.</small>
        )}
        <small>
          {view.review
            ? 'Review in StudyFlow before sending.'
            : view.files.length
              ? 'Only Send submits your attachments.'
              : 'Enter to send · Shift + Enter for a new line'}
        </small>
      </footer>
      {selected && (
        <dialog ref={dialog} aria-label="Image preview" onClose={() => setZoom('')}>
          <button aria-label="Close preview" onClick={() => dialog.current?.close()}>
            <X size={16} />
          </button>
          <img src={selected} alt="Selected area" />
        </dialog>
      )}
    </main>
  );
}
