import { DateLocale } from './dateLocale';
import { DEFAULT_ACCENT, normalizeAccentHex } from '../../data/appearancePalette';
import { watchClock } from './clock';
import { Welcome } from './Welcome';
import {SyncReview} from './SyncReview';
import {SearchWorkspace} from './SearchWorkspace';
import {CheckIns} from './CheckIns';
import { useLanExchange } from './Exchange';
import { lazy, memo, type ContextType, type CSSProperties, useCallback, Suspense, useEffect, useRef, useState } from 'react';
import {PipTools} from './PipTools';
import {PipMark} from './PipMark';
import { Timer, ArrowLeft, Sparkles } from 'lucide-react';
import { PhoneNavigation as Navigation, pageIcon } from './PhoneNavigation';
import { workspace, copies, PhoneWorkspaceChangedError } from './storage';
import { defaults, today, id, elapsed, clock, breakLeft, change, pretty, type Data, type Task } from './model';
import { Phone, titles, type Route, type Entry, type CommitChange } from './shared';
import { Today } from "./Dashboard";
import { Exams, ExamEditor } from './Exams';
import { Analytics } from './Analytics';
import { Tasks } from './Tasks';
import { Plan, TaskEditor, Collections, CollectionEditor } from './Planning';
import { Focus, History, RecordEditor } from './Focus';
import { Achievements } from './Achievements';
import { Flashcards, Card, Practice, TestEditor } from './Study';
import { Hub, Settings, Pip } from './More';
import { useAutomaticUpdate, Updates } from './Updates';
import { plannedEvents } from '../phonePlan';
import { FocusSaver } from './FocusSaver';
import {dotSession} from './dotSession';
import { widgetTimer } from './focusDisplay';
import { usePhoneReminders } from './reminders';
import './phone.css';
import './dashboard.css';
import './tasks.css';
import './mobile-polish.css';
import './pip.css';
import './workspace-ui.css';
import './learning.css';
import './exams.css';
import './analytics.css';
import './achievements.css';
import './record.css';
import './settings.css';
import './study.css';
import './touch-targets.css';
import { sections } from './SettingsUI';
import {Plus, Search, Settings as SettingsIcon, Bell} from 'lucide-react'

const PhoneNavigation = memo(Navigation);
const Notes = lazy(() => import('./Notes'));
const screens = {
  Today,
  Plan,
  Tasks,
  Goals: Collections,
  Subjects: Collections,
  Exams,
  Task: TaskEditor,
  Goal: CollectionEditor,
  Subject: CollectionEditor,
  Exam: ExamEditor,
  Focus,
  History,
  Record: RecordEditor,
  Analytics,
  Achievements,
  Study: Hub,
  Find: SearchWorkspace,
  Lab:lazy(()=>import('./StudyLab')),
  More: Hub,
  Settings,
  Updates,
  Notes,
  Read: Notes,
  Note: Notes,
  Flashcards,
  Deck: Flashcards,
  Card,
  Review: Flashcards,
  Practice,
  Take: Practice,
  Result: Practice,
  Test: TestEditor,
  Pip,
  Chat: Pip,
};
const studyPages: Route[] = ['Study', 'Notes', 'Note', 'Read', 'Flashcards', 'Deck', 'Card', 'Review', 'Practice', 'Test', 'Take', 'Result', 'Lab'];
const customLayouts:Route[]=['Today','Plan','Tasks','Task','Exams','Exam','Record','Analytics','Focus','Pip','Chat'];
const resumable:Route[]=['Today','Tasks','Plan','Goals','Subjects','Exams','Focus','History','Analytics','Achievements','Study','Settings','Notes','Flashcards','Practice','Pip'];
const editors = ['Task', 'Goal', 'Subject', 'Exam', 'Record', 'Note', 'Test', 'Card'];
type Store = Awaited<ReturnType<typeof workspace>>;
export function PhoneApp() {
  const [setup,done]=useState('ready');
  const [store, set] = useState<Store>(),
    [failed, fail] = useState(false);
  useEffect(() => {
    // A blocked localStorage getter can throw before IndexedDB even opens.
    // Route it through the existing retry screen instead of crashing React.
    try {
      if ((window.StudyFlowLan || location.origin === 'https://appassets.androidplatform.net' || import.meta.env.VITE_PHONE_PREVIEW==='1') && !localStorage.getItem('phone.welcome')) done('welcome');
    } catch {
      fail(true);
      return;
    }
    workspace()
      .then(set)
      .catch(() => fail(true));
  }, []);
  if (!store)
    return (
      <div className="phone phone-start" data-theme="light">
        {failed ? (
          <section role="alert">
            <h2>Storage unavailable</h2>
            <p>Existing data was left intact. Allow site storage and check free space.</p><button onClick={() => location.reload()}>Retry</button>
          </section>
        ) : (
          <p role="status">Opening StudyFlow…</p>
        )}
      </div>
    );
  if(setup==='welcome' && !store.onboarded)return <Welcome initial={store.data} complete={async(pair,name,theme,quickMinutes)=>{
    const data=await store.completeSetup({...store.data,theme,preferences:{...(store.data.preferences??defaults),name,quickMinutes}});
    // Compatibility for older builds. The IDB marker committed with the profile.
    try { localStorage.setItem('phone.welcome','1'); } catch { /* quota */ }
    set({...store,data});
    done(pair?'pair':'ready');
  }}/>;
  return <Shell store={store} pair={setup==='pair'} />;
}
// Choose the higher-contrast foreground for a custom or subject accent.
function accentText(hex: string) {
  const [r, g, b] = [1, 3, 5].map(i => {
    const c = parseInt(hex.slice(i, i + 2), 16) / 255;
    return c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4;
  });
  return .2126 * r + .7152 * g + .0722 * b > .179 ? '#101118' : '#fff';
}

function Shell({ store,pair }: { store: Store; pair:boolean }) {
  const [data, set] = useState(store.data),
    [date, selectDate] = useState(today);
  const [now, tick] = useState(Date.now),
    [stack, nav] = useState<Entry[]>(()=>{
      const initial:Entry[]=[{page:'Today'}];
      if(pair)return [...initial,{page:'Settings',id:'sync'}];
      try {
        const last=localStorage.getItem('phone.last') as Route;
        if(store.data.preferences?.reopen && resumable.includes(last) && last!=='Today') initial.push({page:last});
      } catch { /* storage disabled */ }
      return initial;
    });
  const [status, report] = useState('');
  const replacing = useRef(false);
  const stale = useRef(false);
  const [replacementError, setReplacementError] = useState('');
  const [durable, setDurable] = useState(store.data);
  usePhoneReminders(durable);
  const [backupError,backupFailed]=useState(false);
  useEffect(()=>{
    if(durable.preferences?.automatic) copies.add(durable,true).then(()=>backupFailed(false),()=>backupFailed(true));
    else backupFailed(false);
  },[durable]);
  const [menuOpen, setMenuOpen] = useState(false);
  const latest = useRef(data),
    seq = useRef(0);
  const entry = stack.at(-1)!,
    page = entry.page;
  const prefs=data.preferences ?? defaults;
  const upgrade=useAutomaticUpdate(prefs.autoUpdate);
  useEffect(()=>{
    try {
      if(!prefs.reopen) localStorage.removeItem('phone.last');
      else if(resumable.includes(page)) localStorage.setItem('phone.last',page);
    } catch { /* offline storage disabled */ }
  },[prefs.reopen,page]);
  const active = data.timer;
  const subjectAccent = prefs.smart && active ? data.subjects.find(s => s.id === active.subject)?.color : undefined;
  const accent = normalizeAccentHex(subjectAccent ?? prefs.accent) ?? DEFAULT_ACCENT;
  const darkTheme = !['light', 'warm', 'mist'].includes(data.theme);
  const font=prefs.font==='StudyFlow default'?undefined:prefs.font+' Variable, sans-serif';
  const editor = editors.includes(page);
  // Never acknowledge a previously failed workspace edit via a draft-only save.
  const needsFullSave = useRef(false);
  const unconfirmed = useRef(false);
  // A remote commit can win just before an abort. Never retry that old
  // snapshot over the newer records, even after another local keystroke.
  const rejectStale = useCallback((error: unknown) => {
    if (!(error instanceof PhoneWorkspaceChangedError)) return false;
    stale.current = true;
    report('Another save changed this workspace. Your edits here are unsaved.');
    return true;
  }, []);
  const save = useCallback((patch: Partial<Data>, restore=false) => {
    if (replacing.current) return;
    const next = { ...latest.current, ...patch };
    if(patch.timer===null && latest.current.timer && !patch.logs)next.discardedRun=latest.current.timer.id;
    if(restore)next.lanClaims=latest.current.lanClaims;
    latest.current = next;
    set(next);
    if (stale.current) return;
    setReplacementError('');
    const token = ++seq.current;
    unconfirmed.current = true;
    report('Saving…');
    const draftOnly = !restore && !needsFullSave.current &&
      Object.keys(patch).length === 1 && 'draft' in patch;
    if (!draftOnly) needsFullSave.current = true;
    const request = draftOnly ? store.writeDraft(next.draft) : store.write(next, restore);
    request.then(
      (committed) => {
        setDurable(committed);
        if (token === seq.current) {
          unconfirmed.current = false;
          needsFullSave.current = false;
          report('');
          window.dispatchEvent(new Event('studyflow-lan-saved'));
        }
      },
      (error) => {
        if (!rejectStale(error) && !stale.current && token === seq.current) report('Not saved. Check storage or another open window.');
      },
    );
  }, [store, rejectStale]);
  // Destructive changes and timer completions must be durable before the UI
  // offers the next action. Failed writes leave the current workspace usable.
  const commit = useCallback(async (source: Data, ...[patch, restore]: CommitChange) => {
    if (replacing.current || stale.current || latest.current !== source) return false;
    replacing.current = true;
    // A backup or reset is a complete snapshot. Merging it can resurrect
    // private profile fields omitted by older backups or a workspace erase.
    const next = restore ? { ...patch, lanClaims: source.lanClaims } : { ...source, ...patch };
    const token = ++seq.current;
    setReplacementError('');
    report('Saving…');
    try {
      const committed = await store.write(next, restore);
      latest.current = committed;
      set(committed);
      setDurable(committed);
      unconfirmed.current = false;
      needsFullSave.current = false;
      report('');
      window.dispatchEvent(new Event('studyflow-lan-saved'));
      return true;
    } catch (error) {
      if (!rejectStale(error) && !stale.current && seq.current === token) {
        setReplacementError('Change not applied. Check free space and try again.');
        report(unconfirmed.current ? 'Not saved. Check storage or another open window.' : '');
      }
      return false;
    } finally {
      replacing.current = false;
    }
  }, [store, rejectStale]);
  const exchange=useLanExchange(data,!status,store,()=>latest.current,editor,(committed)=>{
    latest.current=committed;
    set(committed);
    setDurable(committed);
  },save);
  const [conversation, resetConversation] = useState(0);
  const pages = useRef(stack);
  pages.current = stack;
  const go = useCallback((page: Route, id?: string, parent?: string) => {
    const target = pages.current.findIndex(v => v.page === page && v.id === id);
    const form = pages.current.findIndex(v => v.page === 'Flashcards');
    if (target >= 0 && target < form && document.querySelector('[data-new-deck][data-dirty="true"]')
      && !confirm('Discard this new deck?')) return;
    nav((prev) => {
      const i = prev.findIndex((v) => v.page === page && v.id === id);
      return i >= 0 ? prev.slice(0, i + 1) : [...prev, { page, id, parent }];
    });
  }, []);
  const back = useCallback(() => {
    nav((s) => (s.length > 1 ? s.slice(0, -1) : s));
  }, []);
  const discard = useRef<HTMLDialogElement>(null);
  function leave() {
    const saver = document.querySelector<HTMLDialogElement>('dialog.sf-night[open]');
    if (saver) { saver.close(); return true; }
    const confirmation = document.querySelector<HTMLDialogElement>('dialog.editor-confirm[open]');
    if (confirmation) { confirmation.close(); return true; }
    if (replacing.current) return true;
    const pipSheet = document.querySelector<HTMLDialogElement>('dialog.pip-chats[open]');
    if(pipSheet){pipSheet.close();return true}
    const popup = document.querySelector('.sf-options[role=listbox]');
    if (popup) {
      popup.dispatchEvent(new CustomEvent('picker-close'));
      return true;
    }
    const focusSheet = document.querySelector<HTMLDialogElement>('dialog.ft-sheet[open]');
    if (focusSheet) { focusSheet.close(); return true; }
    const sheet=document.querySelector('dialog[data-sync-review][open]');
    if(sheet){sheet.dispatchEvent(new Event('cancel',{cancelable:true}));return true}
    if (menuOpen) {
      setMenuOpen(false);
      return true;
    }
    if (page === 'Find') { back(); return true; }
    const details = document.querySelector('main:not([hidden]) details[open]');
    if (details) {
      details.removeAttribute('open');
      return true;
    }
    if (stack.length < 2) return false;
    if (document.querySelector('main:not([hidden]) [data-dirty="true"]')) discard.current?.showModal();
    else back();
    return true;
  }
  const handle = useRef(leave);
  handle.current = leave;
  // Search is a modal route. Keep the previous screen and its scroll
  // position in place while the browser makes the background inert.
  const surfaceIndex = stack.length - (page === 'Find' ? 2 : 1);
  const surface = stack[surfaceIndex].page;
  const root = stack.length === 1;
  const pipPage = surface === 'Pip' || surface === 'Chat';
  const section = surface === 'Settings' ? sections.find(item => item.id === stack[surfaceIndex].id) : undefined;
  const BannerIcon = section?.icon ?? (pipPage ? PipMark : pageIcon(surface));
  useEffect(() => {
    if ((root && !menuOpen) || window.AndroidUpdates) return;
    if (!history.state?.phone) history.pushState({ phone: true }, '');
    const pop = () => {
      if (handle.current()) history.pushState({ phone: true }, '');
    };
    window.addEventListener('popstate', pop);
    return () => {
      window.removeEventListener('popstate', pop);
      if (history.state?.phone) history.back();
    };
  }, [root && !menuOpen]);
  useEffect(() => {
    const android = () => handle.current();
    const widget = () => {
      if (!document.querySelector('[data-dirty="true"]')) go('Focus');
    };
    const escape = (e: KeyboardEvent) => {
      if (e.defaultPrevented || document.querySelector('.sf-options[role=listbox]')) return;
      if (e.key === 'Escape' && !e.isComposing) {
        const field = document.activeElement;
        if (editor && field instanceof HTMLElement && field.matches('input, textarea, select') &&
            !document.querySelector('dialog[open]')) {
          e.preventDefault();
          field.blur();
          return;
        }
        if (android()) e.preventDefault();
      }
      if (e.ctrlKey && e.key.toLowerCase() === 'k' && !editor && !menuOpen &&
          !document.querySelector('dialog[open]')) {
        e.preventDefault();
        go('Find');
      }
    };
    const resize = () => {
      const viewport = window.visualViewport;
      if (viewport) {
        document.documentElement.style.setProperty('--phone-height', viewport.height + 'px');
        if (document.activeElement?.matches('textarea,input'))
          document.activeElement.scrollIntoView({ block: 'center' });
      }
    };
    Object.assign(window, { studyFlowBack: android });
    window.addEventListener('studyflow-open-focus', widget);
    window.addEventListener('keydown', escape);
    window.visualViewport?.addEventListener('resize', resize);
    resize();
    return () => {
      if (window.studyFlowBack === android) delete window.studyFlowBack;
      window.removeEventListener('keydown', escape);
      window.visualViewport?.removeEventListener('resize', resize);
      window.removeEventListener('studyflow-open-focus', widget);
    };
  }, [editor, menuOpen, go]);
  useEffect(() => watchClock(active?.mode === 'focus' || (active?.mode === 'break' && !active.rest?.paused), tick,
    active ? active.since - (active.mode === 'focus' ? active.spent : 0) : 0),
    [active?.mode, active?.since, active?.spent, active?.rest?.paused]);
  useEffect(() => {
    if (active?.mode !== 'break' || active.rest?.paused || latest.current.timer !== active) return;
    const end = active.since + (active.rest?.remaining ?? data.breakMinutes * 60) * 1000;
    if (Date.now() >= end) save({timer:change(active,'paused',end)});
  }, [active, data.breakMinutes, now, save]);
  useEffect(() => {
    // The paired path renews only from authenticated LAN responses.
    if (durable.lan) return;
    const send = () => dotSession(durable.timer, durable.breakMinutes);
    send();
    if (!durable.timer) return;
    const pulse = window.setInterval(send, 5000);
    return () => {window.clearInterval(pulse); dotSession(null, 0);};
  }, [durable.timer, durable.lan, durable.breakMinutes]);
  useEffect(() => {
    if (!window.StudyFlowWidget) return;
    const now = Date.now();
    const savedTimer = durable.timer;
    const events = plannedEvents(
      durable.tasks.map((t) => ({ ...t, label: t.title })),
      now,
    )
      .sort((a, b) => a.start - b.start)
      .slice(0, 8);
    window.StudyFlowWidget?.update(
      JSON.stringify({
        events,
        theme: durable.theme,
        updatedAt: now,
        focus: savedTimer && widgetTimer(savedTimer, durable.breakMinutes, now),
      }),
    );
  }, [durable.timer, durable.tasks, durable.theme, durable.breakMinutes]);
  const start = useCallback((t: Task, custom = false) => {
    const now = Date.now();
    const current = latest.current.timer;
    if (current && (custom || current.task !== t.id) &&
        !confirm('A session for “' + current.title + '” is active. Return to it? “' + t.title + '” will not start.')) return;
    if (!current) {
      save({
        timer: {
          id: latest.current.lan ? 'shared-'+id() : id(),
          title: t.title,
          task: custom ? '' : t.id,
          subject: t.subject,
          start: now,
          since: now,
          spent: 0,
          mode: 'focus',
          target: t.minutes * 60000,
        },
      });
      tick(now);
    }
    go('Focus');
  }, [save, go]);
  return (
    <DateLocale.Provider value={prefs.language === 'English (UK)' ? 'en-GB' : 'en-US'}>
    <div
      className="phone"
      inert={replacing.current}
      data-large={data.scale >= 1.3}
      data-theme={data.theme}
      data-density={prefs.density} data-motion={prefs.motion} data-contrast={prefs.contrast} data-corners={prefs.corners}
      style={{ fontSize: data.scale * (prefs.density==='Compact' ? .9375 : 1) + 'rem',fontFamily:font,
        ...{'--font-body':font,'--font-display':font,'--font-mono':prefs.mono+' Variable, monospace'},
        '--field-label': 0.75 * data.scale + 'rem',
        '--field-value': 0.8125 * data.scale + 'rem',
        '--primary': accent, '--on-primary': accentText(accent),
        '--tint': `color-mix(in srgb, ${accent} ${darkTheme ? 18 : 10}%, var(--bg-surface))`,
        '--ink': `color-mix(in srgb, ${accent} 38%, var(--text-primary))` } as CSSProperties}
    >
      <dialog ref={discard} className="editor-confirm" aria-label="Discard changes">
        <h2>Discard changes?</h2>
        <p>Your unsaved edits will be lost.</p>
        <div>
          <button onClick={()=>discard.current?.close()}>Keep editing</button>
          <button className="danger" onClick={()=>{discard.current?.close(); back()}}>Discard</button>
        </div>
      </dialog>
      <header className="top phone-banner" data-surface={surface}>
        {surfaceIndex > 0 && (
          <button aria-label="Back" className="plain phone-back" onClick={leave}>
            <ArrowLeft />
          </button>
        )}
        <div className="phone-banner-title grow">
          {surface === 'Today' ? <strong>StudyFlow</strong> :
            <h1>{section ? section.title : surface === 'Task' ? (entry.id ? (entry.id.startsWith('event:') ? 'Edit block' : 'Edit task') : entry.parent ? 'New block' : 'New task') : surface === 'Exam' ? (stack[surfaceIndex].id ? 'Edit exam' : 'New exam') : pipPage ? 'Pip' : titles[surface]}</h1>}
          {pipPage && <small>On device</small>}
        </div>
        <small className="phone-save-status" role="status">{status === 'Saving…' ? status : ''}</small>
        {surface === 'Exams' && (
          <button className="task-create primary" aria-label="Add exam" onClick={() => go('Exam')}>
            <Plus size={16} /><span>Add<span className="exam-add-label"> exam</span></span>
          </button>
        )}
        {surface==='Tasks' && <button className="task-create primary" onClick={()=>go('Task')}><Plus size={16}/>Add task</button>}
        {surface==='Today' && <button className="sf-icon" aria-label="Search" onClick={()=>go('Find')}><Search/></button>}
        {pipPage && <PipTools chats={data.chats} current={stack[surfaceIndex].id}
          open={chatId=>{
            if(chatId) go('Chat',chatId);
            else {
              const drafts = document.querySelectorAll<HTMLTextAreaElement>('.pip-composer textarea');
              if (Array.from(drafts).some(field => field.value) &&
                  !confirm('Discard unsent text and start a new conversation?')) return;
              resetConversation(n => n + 1);
              go('Pip');
              requestAnimationFrame(()=>document.querySelector<HTMLTextAreaElement>('main[data-page=Pip] .pip-composer textarea')?.focus());
            }
          }}
          remove={()=>{
            save({chats:data.chats.filter(c=>c.id!==stack[surfaceIndex].id)});
            go('Pip');
          }} />}
        {surface==='Today' && <>
          <button className="sf-icon sf-alert" aria-label="Notifications" onClick={()=>go('Settings','notifications')}><Bell/></button>
          <button className="sf-icon" aria-label="Settings" onClick={()=>go('Settings')}><SettingsIcon/></button>
        </>}
        <div className="phone-banner-decoration" aria-hidden="true">
          <Sparkles className="phone-banner-sparkles" />
          <span className="phone-banner-tile"><BannerIcon /></span>
        </div>
      </header>
      {status && status !== 'Saving…' && (
        <div className="save-warning" role="alert">
          {status}
          {stale.current ? <>
            <button onClick={async () => {
              try {
                await copies.add(latest.current);
                location.reload();
              } catch { report('Could not back up unsaved edits. Check free space before reopening.'); }
            }}>Keep a recovery copy and reopen</button>
          </> : <button onClick={() => save({})}>Retry</button>}
        </div>
      )}
      {replacementError && <div className="save-warning" role="alert">{replacementError}
        <button onClick={() => setReplacementError('')}>Dismiss</button>
      </div>}
      {exchange.plan&&!editor&&<SyncReview key={exchange.plan.id} plan={exchange.plan}
        peer={exchange.peer} last={data.lan?.at} auto={!active&&!menuOpen&&!data.draft}
        busy={exchange.busy} submit={exchange.decide}/>}
      {upgrade&&page!=='Updates'&&<button className="update-notice" onClick={()=>go('Updates')}>Review update · {upgrade}</button>}
      <FocusSaver timer={active} breakMinutes={data.breakMinutes} auto={prefs.focusSaver !== false} now={now}/>
      <CheckIns data={durable} now={now}/>
      {backupError && <p role="alert">Automatic backup failed. Check free storage.</p>}
      {stack.map((item, i) => (
        <Destination
          key={item.page + ':' + item.id + (item.page === 'Pip' ? ':' + conversation : '')}
          visible={i === surfaceIndex || i === stack.length - 1}
          value={{ exchange, entry: item, data, save, commit, go, back, date, selectDate, start, now }}
        />
      ))}
      {active && surface !== 'Focus' && !editor && (
        <button className="mini" onClick={() => go('Focus')}>
          <Timer size={18} />
          {active.mode === 'break' ? active.rest?.paused ? 'Break paused' : 'Break' : active.mode === 'paused' ? 'Paused' : 'Focus'} ·{' '}
          {clock(active.mode === 'break' ? Math.ceil(breakLeft(active,data.breakMinutes,now)/1000)*1000 : elapsed(active, now))}
        </button>
      )}
      {!editor && (
        <PhoneNavigation
          page={surface}
          isFocusing={!!active && active.mode !== 'paused' && !active.rest?.paused}
          menuOpen={menuOpen}
          setMenuOpen={setMenuOpen}
          go={go}
        />
      )}
    </div>
    </DateLocale.Provider>
  );
}

// Keep mounted forms, scroll positions and filters. Deliver the current
// snapshot on reveal without repainting hidden lists for every keystroke.
const Destination = memo(function Destination({ visible, value }: {
  visible: boolean;
  value: ContextType<typeof Phone>;
}) {
  const Screen = screens[value.entry.page];
  return (
    <Phone.Provider value={value}>
      {value.entry.page === 'Find' ? <SearchWorkspace visible={visible} /> :
      <main hidden={!visible} data-page={value.entry.page} data-study={studyPages.includes(value.entry.page) || undefined}>
        <div className={customLayouts.includes(value.entry.page) ? "content" : "content ws"}>
          <Suspense fallback={<p role="status">Loading…</p>}>
            <Screen visible={visible} />
          </Suspense>
        </div>
      </main>}
    </Phone.Provider>
  );
}, (previous, next) => {
  const a = previous.value, b = next.value;
  if (previous.visible !== next.visible || a.entry !== b.entry || a.save !== b.save) return false;
  if (a.data !== b.data) {
    // Release old records and attachments on replacement even while hidden.
    if (next.visible || a.data.draft?.assets !== b.data.draft?.assets) return false;
    const keys = new Set([...Object.keys(a.data), ...Object.keys(b.data)] as (keyof Data)[]);
    for (const key of keys) if (key !== 'draft' && a.data[key] !== b.data[key]) return false;
  }
  if (!next.visible) return true;
  const page = b.entry.page;
  if (page === 'Plan' && a.date !== b.date) return false;
  if (page === 'Settings' && (a.exchange.status !== b.exchange.status ||
      a.exchange.busy !== b.exchange.busy || a.exchange.plan !== b.exchange.plan ||
      a.exchange.peer !== b.exchange.peer)) return false;
  // Focus shows seconds. Other destinations need minute and date boundaries.
  return page === 'Focus' ? a.now === b.now : Math.floor(a.now / 60000) === Math.floor(b.now / 60000);
});
