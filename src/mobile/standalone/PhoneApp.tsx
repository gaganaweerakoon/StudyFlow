import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { House, CalendarDays, Timer, BookOpen, Menu, ArrowLeft } from 'lucide-react';
import { workspace } from './storage';
import { today, id, elapsed, clock, type Data, type Task } from './model';
import { Phone, titles, type Route, type Entry } from './shared';
import { Today, Plan, Tasks, TaskEditor, Collections, CollectionEditor } from './Planning';
import { Focus, History, RecordEditor, Analytics, Achievements } from './Focus';
import { Flashcards, Card, Practice, TestEditor } from './Study';
import { Hub, Settings, Pip } from './More';
import { Updates } from './Updates';
import { plannedEvents } from '../phonePlan';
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
const tabs = [
  ['Today', House],
  ['Plan', CalendarDays],
  ['Focus', Timer],
  ['Study', BookOpen],
  ['More', Menu],
] as const;
const editors = ['Task', 'Goal', 'Subject', 'Exam', 'Record', 'Note', 'Test', 'Card'];
function group(p: Route) {
  if (['Plan', 'Tasks', 'Goals', 'Subjects', 'Exams'].includes(p)) return 'Plan';
  if (['History', 'Focus'].includes(p)) return 'Focus';
  if (
    ['Notes', 'Read', 'Study', 'Flashcards', 'Deck', 'Review', 'Practice', 'Take', 'Result'].includes(p)
  )
    return 'Study';
  return p === 'Today' ? p : 'More';
}
type Store = Awaited<ReturnType<typeof workspace>>;
export function PhoneApp() {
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
  return <Shell store={store} />;
}
function Shell({ store }: { store: Store }) {
  const [data, set] = useState(store.data),
    [date, selectDate] = useState(today);
  const [now, tick] = useState(Date.now),
    [stack, nav] = useState<Entry[]>([{ page: 'Today' }]);
  const [status, report] = useState('');
  const latest = useRef(data),
    seq = useRef(0);
  const entry = stack.at(-1)!,
    page = entry.page;
  const active = data.timer;
  const editor = editors.includes(page);
  function save(patch: Partial<Data>) {
    const next = { ...latest.current, ...patch };
    latest.current = next;
    set(next);
    const token = ++seq.current;
    report('Saving…');
    store.write(next).then(
      () => {
        if (token === seq.current) report('');
      },
      () => {
        if (token === seq.current) report('Not saved. Check storage or another open window.');
      },
    );
  }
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
  useEffect(() => {
    if (root || window.AndroidUpdates) return;
    if (!history.state?.phone) history.pushState({ phone: true }, '');
    const pop = () => {
      if (handle.current()) history.pushState({ phone: true }, '');
    };
    window.addEventListener('popstate', pop);
    return () => {
      window.removeEventListener('popstate', pop);
      if (history.state?.phone) history.back();
    };
  }, [root]);
  useEffect(() => {
    const android = () => handle.current();
    const widget = () => {
      if (!document.querySelector('[data-dirty="true"]')) go('Focus');
    };
    const refresh = () => tick(Date.now());
    const escape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') android();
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
    const events = plannedEvents(
      data.tasks.map((t) => ({ ...t, label: t.title })),
      now,
    )
      .sort((a, b) => a.start - b.start)
      .slice(0, 8);
    window.StudyFlowWidget?.update(
      JSON.stringify({
        events,
        theme: data.theme,
        updatedAt: now,
        focus: active && {
          title: active.title,
          phase: active.mode,
          running: active.mode !== 'paused',
          stopwatch: true,
          seconds: Math.floor(elapsed(active, now) / 1000),
        },
      }),
    );
  }, [active, data.tasks, data.theme]);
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
      style={{ fontSize: data.scale + 'rem' }}
    >
      <div className="top">
        {root ? (
          <img alt="" src={logo} width={29} />
        ) : (
          <button aria-label="Back" className="plain" onClick={leave}>
            <ArrowLeft />
          </button>
        )}
        <strong>{root ? 'StudyFlow' : titles[page]}</strong>
        <small role="status">{status === 'Saving…' ? status : ''}</small>
      </div>
      {status && status !== 'Saving…' && (
        <div role="alert">
          {status}
          <button onClick={() => save({})}>Retry</button>
        </div>
      )}
      {stack.map((item, i) => {
        const Screen = screens[item.page];
        return (
          <Phone.Provider
            key={item.page + ':' + item.id}
            value={{ entry: item, data, save, go, back, date, selectDate, start, now }}
          >
            <main hidden={i !== stack.length - 1}>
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
        <nav aria-label="Main">
          {tabs.map(([name, Icon]) => (
            <button
              key={name}
              aria-current={group(page) === name ? 'page' : undefined}
              onClick={() => go(name)}
            >
              <Icon size={22} />
              {name}
            </button>
          ))}
        </nav>
      )}
    </div>
  );
}
