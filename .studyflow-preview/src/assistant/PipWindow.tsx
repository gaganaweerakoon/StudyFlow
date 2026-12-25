import { useEffect, useRef, useState } from 'react';
import { invoke } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { ArrowUp, Expand, Plus, ScanLine, Square, X } from 'lucide-react';
import AssistantMarkdown from './AssistantMarkdown';
import type { PipAction, PipView } from './pipDesktop';
import './pipWindow.css';

function dispatch(action: PipAction) { return invoke<void>('pip_action', { action }); }

export function PipWindow() {
  const [view, setView] = useState<PipView>();
  const [draft, setDraft] = useState('');
  const [error, setError] = useState('');
  const seq = useRef(0);
  const input = useRef<HTMLTextAreaElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const pending = useRef<{draft:string; files:string[]} | null>(null);
  const session = useRef('');
  useEffect(() => {
    let live = true;
    const subscriptions = [
      listen<PipView | null>('pip-view', ({payload:v}) => {
        if (!live) return;
        if (!v) {
          setView(undefined); setDraft(''); session.current = '';
          void dispatch({type:'ready'}); return;
        }
        document.documentElement.dataset.theme = v.theme;
        document.documentElement.classList.toggle('dark', v.theme === 'dark' || v.theme === 'midnight');
        if (session.current !== v.session) {
          pending.current = null;
          session.current = v.session;
          seq.current = v.seq;
        }
        if (v.seq >= seq.current || v.busy) {
          seq.current = v.seq;
          setDraft(v.draft);
        }
        setView(v);
        setError('');
      }, {target:'pip'}),
      listen('pip-focus', () => input.current?.focus(), {target:'pip'}),
    ];
    Promise.all(subscriptions).then(() => { if (live) return dispatch({type:'ready'}); }).catch(() => setError('Could not connect to StudyFlow.'));
    const retry = window.setInterval(() => {
      if (live && !session.current) void dispatch({type:'ready'}).catch(() => setError('Could not reach StudyFlow.'));
    }, 1500);
    return () => { window.clearInterval(retry); live = false; subscriptions.forEach(p => void p.then(off => off())); };
  }, []);
  const last = view?.messages.at(-1);
  useEffect(() => {
    if (list.current) list.current.scrollTop = list.current.scrollHeight;
  }, [last?.id, last?.text]);
  useEffect(() => { if (!view?.busy) input.current?.focus(); }, [view?.session, view?.busy, view?.files.length]);
  function act(action: PipAction) {
    void dispatch({...action, session:session.current}).catch(() => setError('Could not reach StudyFlow. Reopen Pip.'));
  }
  const ready = view && view.seq === seq.current && view.draft === draft;
  const canSend = !!view && !view.busy && (!!draft.trim() || !!view.files.length) &&
    (view.filesAllowed || !view.files.length);
  function send() {
    if (!view || !canSend) return;
    if (!ready) { pending.current = {draft,files:view.files.map(f=>f.id)}; return; }
    pending.current = null;
    act({type:'send', text:draft, seq:seq.current, files:view.files.map(f => f.id)});
  }
  useEffect(() => {
    if (!pending.current || !ready || !view) return;
    const expected = pending.current;
    pending.current = null;
    if (draft === expected.draft && JSON.stringify(view.files.map(f=>f.id)) === JSON.stringify(expected.files)) send();
  }, [view, ready]);
  if (!view) return <p role="status" className="p-4">{error || 'Connecting to StudyFlow…'}</p>;
  return <main className="quick-pip">
    <header>
      <strong>{view.name}</strong>
      <small>{view.temporary ? 'Temporary chat' : 'Study chat'}</small>
      <button title="New chat" aria-label="New chat" disabled={view.busy || !!draft || !!view.files.length}
        onClick={() => act({type:'new'})}><Plus size={18}/></button>
      <button aria-label="Open in StudyFlow" title="Open in StudyFlow" onClick={() => act({type:'expand'})}><Expand size={17}/></button>
    </header>
    <div className="quick-thread" ref={list} role="log">
      {!view.messages.length && <section>
        <ScanLine size={34}/>
        <h1>Ask about your screen</h1>
        <p>{view.shortcut ? 'Press Alt + P' : 'Choose Capture'} and drag over a question. Press Esc to cancel.</p>
      </section>}
      {view.messages.map(m => <article key={m.id} data-role={m.role}>
        {m.filenames.map((filename,i) => <small key={i}>{filename}</small>)}
        {m.role === 'user' ? m.text : m.text ? <div className="pip-markdown"><AssistantMarkdown text={m.text} busy={view.busy} noteDiagrams={!view.busy || m.id !== last?.id}/></div> : view.busy ? 'Thinking…' : ''}
      </article>)}
    </div>
    <footer>
      {(error || view.notice) && <p role="status">{error || view.notice}</p>}
      {view.files.map(f => <div className="quick-file" key={f.id}>
        {f.preview && <img alt="Selected screenshot or image" src={f.preview}/>}
        <span>{f.name}</span>
        <button disabled={view.busy} aria-label={'Remove ' + f.name} onClick={() => act({type:'remove',id:f.id})}><X size={16}/></button>
      </div>)}
      <textarea ref={input} rows={3} aria-label="Message Pip" placeholder="Ask a question or send just the image"
        value={draft} disabled={view.busy} onChange={e => {
          pending.current = null;
          setDraft(e.target.value);
          act({type:'draft', text:e.target.value, seq:++seq.current});
        }} onKeyDown={e => {
          if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
            e.preventDefault(); if (!e.repeat) send();
          }
        }}/>
      <div className="quick-row">
        <button title={view.shortcut ? 'Capture screen area (Alt + P)' : 'Alt + P unavailable. Click to capture.'} onClick={() => act({type:'capture'})} disabled={view.busy}>
          <ScanLine size={17}/>Capture {view.shortcut && <kbd>Alt + P</kbd>}
        </button>
        {view.busy ? <button aria-label="Stop" onClick={() => act({type:'stop'})}><Square size={15}/></button> :
          <button className="quick-send" aria-label="Send" disabled={!canSend} onClick={send}><ArrowUp size={18}/></button>}
      </div>
      {!view.shortcut && <small>Alt + P unavailable. Use Capture instead.</small>}
      <small>{!view.filesAllowed && view.files.length ? 'Attachments are off in Pip privacy settings.' :
        view.review ? 'Review in StudyFlow before sending to Gemini.' : 'Gemini online · Captures stay here until you send.'}</small>
    </footer>
  </main>;
}
