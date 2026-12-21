import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { useApp } from '../../context/AppContext';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { CalendarDays, Clock3, ExternalLink, Headphones, ListChecks, Timer, X } from 'lucide-react';
import { readToday, type TodayIntent } from './today';
import { TodaySummary } from './TodaySummary';
import './today.css';

type Plan = ReturnType<typeof readToday>;
type Slot = Plan['current'][number];

function Recording({ url }: { url: string }) {
  const [failed, setFailed] = useState(false);
  const host = new URL(url).hostname;
  return (
    <div className="pip-today-resource">
      <a href={url} target="_blank" rel="noopener noreferrer" title={url}
        onClick={event => {
          if (!isTauri()) return;
          event.preventDefault();
          setFailed(false);
          void invoke('open_note_link', { url }).catch(() => setFailed(true));
        }}>
        <span>Open recording <ExternalLink size={14} aria-hidden="true" /></span>
        <small>{host}</small>
      </a>
      {failed && <div role="alert">Could not open the browser. Copy this link to try again: <code>{url}</code></div>}
    </div>
  );
}

function Session({ row, label }: { row: Slot; label: string }) {
  return (
    <article>
      <div className="pip-today-info">
        <div className="pip-today-time">
          <span>{label}</span>
          <time>{row.range}</time>
          <span>{row.subject}</span>
        </div>
        <strong>{row.title}</strong>
        {row.chapter && row.chapter !== row.title && <div>{row.chapter}</div>}
        {row.task && row.task !== row.title && row.task !== row.chapter && <div>Task · {row.task}</div>}
      </div>
      {row.url ? <Recording key={row.url} url={row.url} /> : <small>Recording link unavailable</small>}
    </article>
  );
}

function Schedule({ plan, intent }: { plan: Plan; intent: TodayIntent }) {
  const [current, ...overlaps] = plan.current;
  const [next, ...later] = plan.upcoming;
  const showNext = intent !== 'now' || !current;
  const more = [...overlaps, ...(showNext ? later : plan.upcoming)];
  const remaining = plan.current.length + plan.upcoming.length;
  return (
    <>
      {plan.rest && <strong>{plan.rest}</strong>}
      {current && <Session row={current} label={current.live ? 'Live now' : 'Now'} />}
      {showNext && next && <Session row={next} label="Next" />}
      {!plan.planned ? <strong>Open day · No study sessions planned today.</strong>
        : !next && (!current || intent === 'next') && <div>No more sessions start today.</div>}
      {plan.due.length > 0 && <section aria-label="Open deadlines">
        <strong>{current ? 'Also due' : 'Suggested next tasks'}</strong>
        <p>Open tasks due today or earlier, oldest deadline first.</p>
        {plan.due.map(item => <article key={item.id}>
          <div className="pip-today-info">
            <strong>{item.title}</strong>
            <small>{[item.subject, item.due].filter(Boolean).join(' · ')}</small>
            {item.next && <span>Next step · {item.next}</span>}
          </div>
        </article>)}
      </section>}
      {more.length > 0 && (
        <details open={intent === 'left'}>
          <TodaySummary icon={CalendarDays} label="More on the schedule" badge={more.length} />
          {more.map(row => <Session key={row.id} row={row} label={
            overlaps.includes(row) ? 'Also scheduled now' : 'Later'} />)}
        </details>
      )}
      {plan.unscheduled.length > 0 && (
        <details open={intent === 'left'}>
          <TodaySummary icon={Headphones} label="Unfinished recordings from other slots" badge={plan.unscheduled.length} />
          {plan.unscheduled.map(row => <Session key={row.id} row={row} label="Planned slot" />)}
        </details>
      )}
      <div className="pip-today-stats">
        <span><CalendarDays size={14} aria-hidden="true" />{plan.planned} planned</span>
        <span><ListChecks size={15} aria-hidden="true" />{remaining} current or upcoming</span>
        <span><Timer size={14} aria-hidden="true" />{plan.focus} min verified focus</span>
        <span><Headphones size={14} aria-hidden="true" />{plan.incomplete} incomplete recording{plan.incomplete === 1 ? '' : 's'}</span>
      </div>
    </>
  );
}

type Props = {
  app: Pick<ReturnType<typeof useApp>, 'sessions' | 'tasks' | 'subjects' | 'focusHistory' | 'readAgendaDateSessions'>;
  timezone?: string;
  intent: TodayIntent;
  paused: boolean;
  close: () => void;
  children?: ReactNode;
};

export function TodayPanel({ app, timezone, intent, paused, close, children }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const panel = dialog.current!;
    panel.showModal();
    return () => panel.close();
  }, []);

  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    let timer: number;
    function refresh() {
      window.clearTimeout(timer);
      setNow(new Date());
      timer = window.setTimeout(refresh, 60_000 - Date.now() % 60_000);
    }
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', refresh);
    };
  }, []);
  const { tasks, subjects, focusHistory, readAgendaDateSessions } = app;
  const plan = useMemo(() => paused ? null :
    readToday({ tasks, subjects, focusHistory, readAgendaDateSessions }, timezone, now),
    [tasks, subjects, focusHistory, readAgendaDateSessions, app.sessions, timezone, now, paused]);

  return (
    <dialog ref={dialog} className="pip-today" aria-label="Today in Pip"
      onCancel={event => { event.preventDefault(); close(); }}
      onKeyDown={event => { if (event.key === 'Escape') event.stopPropagation(); }}
      onClick={event => { if (event.target === event.currentTarget) close(); }}>
      <div className="pip-today-content">
        <div className="pip-today-header">
          <strong>Today</strong>
          {plan && <span><Clock3 size={13} aria-hidden="true" />{plan.time} · {plan.zone}</span>}
          <button type="button" className="pip-icon" aria-label="Close Today" onClick={close}><X size={16} /></button>
        </div>
        {plan ? <Schedule key={intent} plan={plan} intent={intent} /> :
          <p>To see Today, enable Workspace and its calendar, tasks, syllabus and focus channels in Study Chats.</p>}
        {plan && children}
      </div>
    </dialog>
  );
}
