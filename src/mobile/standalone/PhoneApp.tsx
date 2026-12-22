import { Welcome } from './Welcome';
import {SyncReview} from './SyncReview';
import {SearchWorkspace} from './SearchWorkspace';
import {CheckIns} from './CheckIns';
import { useLanExchange } from './Exchange';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { Timer, ArrowLeft, CalendarDays, House, MessagesSquare, Sparkles } from 'lucide-react';
import { PhoneNavigation } from './PhoneNavigation';
import { workspace, copies } from './storage';
import { defaults, today, id, elapsed, clock, pretty, type Data, type Task } from './model';
import { Phone, titles, type Route, type Entry } from './shared';
import { Today, Plan, Tasks, TaskEditor, Collections, CollectionEditor } from './Planning';
import { Focus, History, RecordEditor, Analytics, Achievements } from './Focus';
import { Flashcards, Card, Practice, TestEditor } from './Study';
import { Hub, Settings, Pip } from './More';
import { useAutomaticUpdate, Updates } from './Updates';
import { plannedEvents } from '../phonePlan';
import { usePhoneReminders } from './reminders';
import logo from '../../../android/web/studyflow-icon.svg';
import './phone.css';

const Notes = lazy(() => import('./Notes'));
const screens = {
  Today,
  Plan,
  Tasks,
  Goals: Collections,
  Subjects: Collections,
  Exams: Collections,
  Task: TaskEditor,
  Goal: CollectionEditor,
  Subject: CollectionEditor,
  Exam: CollectionEditor,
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
const resumable:Route[]=['Today','Tasks','Plan','Goals','Subjects','Exams','Focus','History','Analytics','Achievements','Study','Settings','Notes','Flashcards','Practice','Pip'];
const editors = ['Task', 'Goal', 'Subject', 'Exam', 'Record', 'Note', 'Test', 'Card'];
type Store = Awaited<ReturnType<typeof workspace>>;
export function PhoneApp() {
  const [setup,done]=useState(()=>window.StudyFlowLan && !localStorage.getItem('phone.welcome')?'welcome':'ready');
  const [store, set] = useState<Store>(),
    [failed, fail] = useState(false);
  useEffect(() => {
    workspace()
      .then(set)
      .catch(() => fail(true));
  }, []);
  if (!store)
    return (
      <div className="phone">
        {failed ? (
          <section role="alert">
            Could not open phone storage. Existing data was left intact. Allow site storage and check
            free space.<button onClick={() => location.reload()}>Retry</button>
          </section>
        ) : (
          <p role="status">Opening StudyFlow…</p>
        )}
      </div>
    );
  if(setup==='welcome')return <Welcome initial={store.data} complete={async(pair,name,theme,quickMinutes)=>{
    const data=await store.write({...store.data,theme,preferences:{...(store.data.preferences??defaults),name,quickMinutes}});
    localStorage.setItem('phone.welcome','1');
    set({...store,data});
    done(pair?'pair':'ready');
  }}/>;
  return <Shell store={store} pair={setup==='pair'} />;
}
function Shell({ store,pair }: { store: Store; pair:boolean }) {
  const [data, set] = useState(store.data),
    [date, selectDate] = useState(today);
  const [now, tick] = useState(Date.now),
    [stack, nav] = useState<Entry[]>(()=>{
      const initial:Entry[]=[{page:'Today'}];
      if(pair)return [...initial,{page:'Settings'}];
      try {
        const last=localStorage.getItem('phone.last') as Route;
        if(store.data.preferences?.reopen && resumable.includes(last) && last!=='Today') initial.push({page:last});
      } catch { /* storage disabled */ }
      return initial;
    });
  const [status, report] = useState('');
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
  const accent=(prefs.smart && active && data.subjects.find(s=>s.id===active.subject)?.color)||prefs.accent;
  const font=prefs.font==='StudyFlow default'?undefined:prefs.font+' Variable, sans-serif';
  const editor = editors.includes(page);
  // Never acknowledge a previously failed workspace edit via a draft-only save.
  const needsFullSave = useRef(false);
  function save(patch: Partial<Data>, restore=false) {
    const next = { ...latest.current, ...patch };
    if(restore)next.lanClaims=latest.current.lanClaims;
    latest.current = next;
    set(next);
    const token = ++seq.current;
    report('Saving…');
    const draftOnly = !restore && !needsFullSave.current &&
      Object.keys(patch).length === 1 && 'draft' in patch;
    if (!draftOnly) needsFullSave.current = true;
    const request = draftOnly ? store.writeDraft(next.draft) : store.write(next, restore);
    request.then(
      (committed) => {
        setDurable(committed);
        if (token === seq.current) {
          needsFullSave.current = false;
          report('');
          window.dispatchEvent(new Event('studyflow-lan-saved'));
        }
      },
      () => {
        if (token === seq.current) report('Not saved. Check storage or another open window.');
      },
    );
  }
  const exchange=useLanExchange(data,!status,store,()=>latest.current,editor,(committed)=>{
    latest.current=committed;
    set(committed);
    setDurable(committed);
  });
  function go(page: Route, id?: string, parent?: string) {
    nav((prev) => {
      const i = prev.findIndex((v) => v.page === page && v.id === id);
      return i >= 0 ? prev.slice(0, i + 1) : [...prev, { page, id, parent }];
    });
  }
  function back() {
    nav((s) => (s.length > 1 ? s.slice(0, -1) : s));
  }
  function leave() {
    const sheet=document.querySelector('dialog[data-sync-review][open]');
    if(sheet){sheet.dispatchEvent(new Event('cancel',{cancelable:true}));return true}
    if (menuOpen) {
      setMenuOpen(false);
      return true;
    }
    const details = document.querySelector('main:not([hidden]) details[open]');
    if (details) {
      details.removeAttribute('open');
      return true;
    }
    if (stack.length < 2) return false;
    if (
      !document.querySelector('main:not([hidden]) [data-dirty="true"]') ||
      confirm('Discard unsaved edits?')
    )
      back();
    return true;
  }
  const handle = useRef(leave);
  handle.current = leave;
  const root = stack.length === 1;
  const pipPage = page === 'Pip' || page === 'Chat';
  const showBanner = page === 'Today' || page === 'Focus' || pipPage;
  const BannerIcon = pipPage ? MessagesSquare : page === 'Focus' ? Timer : House;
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
    const refresh = () => tick(Date.now());
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') android();
      if(e.ctrlKey&&e.key.toLowerCase()==='k'&&!editor&&!menuOpen){e.preventDefault();go('Find')}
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
    document.addEventListener('visibilitychange', refresh);
    window.visualViewport?.addEventListener('resize', resize);
    resize();
    return () => {
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('keydown', escape);
      window.visualViewport?.removeEventListener('resize', resize);
      window.removeEventListener('studyflow-open-focus', widget);
    };
  }, []);
  useEffect(() => {
    const timer = setInterval(() => tick(Date.now()), active ? 1000 : 30000);
    return () => clearInterval(timer);
  }, [active]);
  useEffect(() => {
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
        focus: savedTimer && {
          title: savedTimer.title,
          phase: savedTimer.mode,
          running: savedTimer.mode !== 'paused',
          stopwatch: true,
          seconds: Math.floor(elapsed(savedTimer, now) / 1000),
        },
      }),
    );
  }, [durable.timer, durable.tasks, durable.theme]);
  function start(t: Task, custom = false) {
    const now = Date.now();
    if (!latest.current.timer) {
      save({
        timer: {
          id: id(),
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
  }
  return (
    <div
      className="phone"
      data-large={data.scale >= 1.3}
      data-theme={data.theme}
      data-density={prefs.density} data-motion={prefs.motion} data-contrast={prefs.contrast} data-corners={prefs.corners}
      style={{ fontSize: data.scale * (prefs.density==='Compact'?.875:1) + 'rem',fontFamily:font,
        ...{'--font-body':font,'--font-display':font,'--font-mono':prefs.mono+' Variable, monospace'},
        ...(accent?{'--primary':accent,'--tint':'color-mix(in srgb, '+accent+' 12%, var(--bg-surface))'}:{}) }}
    >
      <div className={showBanner ? 'top phone-banner' : 'top'}>
        {!root && (
          <button aria-label="Back" className="plain phone-back" onClick={leave}>
            <ArrowLeft />
          </button>
        )}
        {root && !showBanner && <img alt="" src={logo} width={29} />}
        <div className="phone-banner-title grow">
          {page === 'Today' && <small className="home-date"><CalendarDays size={14} />{new Date(now).toLocaleDateString(prefs.language.endsWith('(UK)')?'en-GB':'en-US',{weekday:'short',month:'short',day:'numeric'})}</small>}
          <strong>{page === 'Today' ? 'StudyFlow' : pipPage ? 'Pip' : titles[page]}</strong>
          {pipPage && <small>On device</small>}
        </div>
        <small className="phone-save-status" role="status">{status === 'Saving…' ? status : ''}</small>
        {showBanner && <div className="phone-banner-decoration" aria-hidden="true">
          <Sparkles className="phone-banner-sparkles" />
          <span className="phone-banner-tile"><BannerIcon /></span>
        </div>}
      </div>
      {status && status !== 'Saving…' && (
        <div role="alert">
          {status}
          <button onClick={() => save({})}>Retry</button>
        </div>
      )}
      {exchange.plan&&!editor&&<SyncReview key={exchange.plan.id} plan={exchange.plan}
        peer={exchange.peer} last={data.lan?.at} auto={!active&&!menuOpen&&!data.draft}
        busy={exchange.busy} submit={exchange.decide}/>}
      {upgrade&&page!=='Updates'&&<button onClick={()=>go('Updates')}>Review update · {upgrade}</button>}
      <CheckIns data={durable} now={now}/>
      {backupError && <p role="alert">Automatic backup failed. Check free storage.</p>}
      {stack.map((item, i) => {
        const Screen = screens[item.page];
        return (
          <Phone.Provider
            key={item.page + ':' + item.id}
            value={{ exchange, entry: item, data, save, go, back, date, selectDate, start, now }}
          >
            <main hidden={i !== stack.length - 1} data-page={item.page}>
              <div className="content">
                <Suspense fallback={<p role="status">Loading…</p>}>
                  <Screen />
                </Suspense>
              </div>
            </main>
          </Phone.Provider>
        );
      })}
      {active && page !== 'Focus' && !editor && (
        <button className="mini" onClick={() => go('Focus')}>
          <Timer size={18} />
          {active.mode === 'break' ? 'Break' : active.mode === 'paused' ? 'Paused' : 'Focus'} ·{' '}
          {clock(elapsed(active, now))}
        </button>
      )}
      {!editor && (
        <PhoneNavigation
          page={page}
          isFocusing={!!active && active.mode !== 'paused'}
          menuOpen={menuOpen}
          setMenuOpen={setMenuOpen}
          go={go}
        />
      )}
    </div>
  );
}
