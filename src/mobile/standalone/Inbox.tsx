import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Bell, Settings, X, AlarmClock } from 'lucide-react';
import { defaults, type Data } from './model';
import { buildNotices, quiet, type Notice } from './mobileAlerts';
import { wakeConfig } from './WakeSettings';
import { useNotificationPermission } from './reminders';
import type { Route } from './shared';

import { collection } from './medals';
const storage = 'studyflow.mobile.inbox.1';
const tabs = ['All', 'Unread', 'Upcoming'] as const;
function read(): Notice[] {
  try {
    const value = JSON.parse(localStorage.getItem(storage) || '[]');
    if (Array.isArray(value))
      return value
        .filter((n) => typeof n?.id === 'string' && typeof n.title === 'string' && Number.isFinite(n.at))
        .slice(0, 150);
  } catch {}
  return [];
}
function payload(n: Notice, p: typeof defaults) {
  return {
    id: n.snoozed ? n.id + '~' + n.snoozed : n.id,
    time: n.at,
    title: n.alert,
    exact: false,
    silent: !p.sounds,
    until: n.until,
  };
}
type Props = {
  command: (value: string) => void;
  data: Data;
  go: (r: Route, id?: string) => void;
  backupFailed: boolean;
  update: string;
  home: boolean;
};
export function MobileInbox({ command, data, go, backupFailed, update, home }: Props) {
  const [now, tick] = useState(Date.now);
  const [rows, setRows] = useState(read);
  const records = useRef(rows);
  const [tab, select] = useState<(typeof tabs)[number]>('All');
  const [warning, warn] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const allowed = useNotificationPermission();
  const p = data.preferences ?? defaults;
  const alarm = wakeConfig(p);
  const initial = useRef(data.timer);
  const [recovery, setRecovery] = useState(!!initial.current);
  const earned = useMemo(() => collection(data).earned.map((b) => b.title), [data]);
  const awards = useRef(new Set(earned));
  const previous = useRef('');
  const schedule = useMemo(
    () => buildNotices(data, now, backupFailed, update),
    [data, now, backupFailed, update],
  );
  const save = (next: Notice[]) => {
    records.current = next.slice(0, 150);
    setRows(records.current);
    try {
      localStorage.setItem(storage, JSON.stringify(records.current));
    } catch {}
  };
  useEffect(() => {
    const sync = () => {
      tick(Date.now());
      try {
        if (window.StudyWake && window.StudyWake.save(alarm) < 0)
          warn('Wake-up alarm could not be scheduled. Check alarm access in Settings.');
        else warn('');
      } catch {
        warn('Could not save the wake-up alarm.');
      }
    };
    sync();
    const timer = setInterval(() => tick(Date.now()), 15000);
    window.addEventListener('studyflow-reminders-refresh', sync);
    window.addEventListener('focus', sync);
    return () => {
      clearInterval(timer);
      window.removeEventListener('studyflow-reminders-refresh', sync);
      window.removeEventListener('focus', sync);
    };
  }, [alarm]);
  useEffect(() => {
    const clear = () => save([]);
    window.addEventListener('studyflow-clear-inbox', clear);
    return () => window.removeEventListener('studyflow-clear-inbox', clear);
  }, []);
  useEffect(() => {
    const current = Date.now();
    const due = schedule.filter((n) => n.at <= current);
    const missed = window.StudyWake?.missed();
    if (missed)
      due.push({
        id: 'alarm-' + missed,
        at: missed,
        title: 'Missed wake-up alarm',
        detail: 'Review your next alarm.',
        page: 'Settings',
        target: 'notifications',
      });
    for (const name of earned) {
      if (!awards.current.has(name) && p.awards)
        due.push({
          id: 'earned-' + name,
          at: current,
          title: 'Achievement earned',
          detail: name,
          page: 'Achievements',
          target: name,
        });
      awards.current.add(name);
    }
    const known = new Set(records.current.map((n) => n.id));
    const added = due.filter((n) => !known.has(n.id));
    const snoozed = records.current.filter((n) => n.snoozed && n.snoozed <= current);
    if (!added.length && !snoozed.length) return;
    const arrivals = [
      ...added,
      ...snoozed
        .filter((n) => schedule.some((s) => s.id === n.id))
        .map((n) => ({ ...n, at: n.snoozed!, read: false })),
    ];
    for (const n of arrivals) {
      if (
        n.alert &&
        allowed &&
        data.notifications &&
        !quiet(current, p) &&
        !quiet(n.at, p) &&
        current - n.at < 120000
      )
        window.StudyWake?.deliver(JSON.stringify(payload(n, p)));
    }
    save([
      ...arrivals.sort((a, b) => b.at - a.at).map((n) => ({ ...n, snoozed: undefined })),
      ...records.current.filter((n) => !snoozed.includes(n)),
    ]);
  }, [schedule, allowed]);
  useEffect(() => {
    if (!window.StudyFlowAlarms) return;
    const current = Date.now();
    const entries =
      allowed && data.notifications
        ? [
            ...schedule.filter((n) => n.at > current),
            ...rows
              .filter((n) => n.snoozed && n.snoozed > current && schedule.some((s) => s.id === n.id))
              .map((n) => ({ ...n, at: n.snoozed! })),
          ]
            .filter((n) => n.alert && !quiet(n.at, p) && n.id.length <= 256)
            .sort((a, b) => a.at - b.at)
            .slice(0, 128)
            .map((n) => payload(n, p))
        : [];
    const json = JSON.stringify(entries);
    if (previous.current === json) return;
    if (window.StudyFlowAlarms.replace(json) >= 0) previous.current = json;
    else warn('Android could not schedule study reminders.');
  }, [schedule, rows, allowed]);
  function open(n: Notice) {
    dialog.current?.close();
    save(records.current.map((row) => (row.id === n.id ? { ...row, read: true } : row)));
    if (n.page === 'Task' && !data.tasks.some((t) => t.id === n.target)) return go('Plan');
    if (n.page === 'Exam' && !data.exams.some((e) => e.id === n.target)) return go('Exams');
    if (n.page === 'Result' && !data.attempts.some((a) => a.id === n.target)) return go('Practice');
    if (n.page === 'Focus' && n.id.startsWith('start-') && !data.timer) return go('Plan');
    if (n.page === 'Focus') return go('Focus');
    go(n.page, n.target);
  }
  useEffect(() => {
    const handle = () => {
      const key = window.StudyWake?.take().replace(/~[0-9]+$/, '');
      if (!key) return;
      if (key.startsWith('timer-action:')) return command(key);
      if (key === 'wake') return go('Today');
      if (key === 'focus') return go('Focus');
      const row = records.current.find((n) => n.id === key) || schedule.find((n) => n.id === key);
      if (row) open(row);
      else if (/^(lead|start|bed|wind)-/.test(key)) go('Plan');
      else if (key.startsWith('timer-') || key.startsWith('stretch-')) go('Focus');
      else if (key.startsWith('exam-')) go('Exams');
      else dialog.current?.showModal();
    };
    handle();
    window.addEventListener('studyflow-open-reminder', handle);
    return () => window.removeEventListener('studyflow-open-reminder', handle);
  }, [schedule, go, command]);
  const unread = rows.filter((n) => !n.read && !n.snoozed);
  const upcoming = [
    ...schedule.filter((n) => n.at > now && n.at - now < 7 * 86400000 && !rows.some((r) => r.id === n.id)),
    ...rows.filter((n) => n.snoozed).map((n) => ({ ...n, at: n.snoozed! })),
  ].sort((a, b) => a.at - b.at);
  const display = tab === 'All' ? rows : tab === 'Unread' ? unread : upcoming;
  const showRecovery = recovery && data.timer && data.timer.id === initial.current?.id;
  return (
    <>
      {home && (
        <button
          className="sf-icon sf-alert"
          aria-label={'Notifications' + (unread.length ? ', ' + unread.length + ' unread' : '')}
          data-unread={unread.length > 0}
          onClick={() => dialog.current?.showModal()}
        >
          <Bell />
        </button>
      )}
      {createPortal(
        <>
          {showRecovery && (
            <aside className="sf-recover">
              <span>Unfinished timer · {data.timer?.title}</span>
              <button
                onClick={() => {
                  setRecovery(false);
                  go('Focus');
                }}
              >
                Review
              </button>
              <button aria-label="Dismiss" onClick={() => setRecovery(false)}>
                <X size={16} />
              </button>
            </aside>
          )}
          {warning && (
            <aside role="alert" className="sf-recover">
              <span>{warning}</span>
              <button
                onClick={() => {
                  warn('');
                  go('Settings', 'notifications');
                }}
              >
                Settings
              </button>
              <button aria-label="Dismiss" onClick={() => warn('')}>
                <X size={16} />
              </button>
            </aside>
          )}
          <dialog ref={dialog} className="sf-mail" aria-label="Notifications">
            <header>
              <strong>Notifications</strong>
              <button
                aria-label="Notification settings"
                onClick={() => {
                  dialog.current?.close();
                  go('Settings', 'notifications');
                }}
              >
                <Settings size={19} />
              </button>
              <button aria-label="Close notifications" onClick={() => dialog.current?.close()}>
                <X size={20} />
              </button>
            </header>
            <nav>
              {tabs.map((t) => (
                <button key={t} aria-pressed={tab === t} onClick={() => select(t)}>
                  {t}
                  {t === 'Unread' && unread.length ? ' (' + unread.length + ')' : ''}
                </button>
              ))}
            </nav>
            <section>
              {!display.length && (
                <p>{tab === 'Upcoming' ? 'No reminders in the next seven days.' : 'You’re all caught up.'}</p>
              )}
              {display.map((n) => (
                <article key={n.id} data-unread={!n.read && tab !== 'Upcoming'}>
                  <button onClick={() => open(n)}>
                    <strong>{n.title}</strong>
                    <span>{n.detail}</span>
                    <time>
                      {new Date(n.at).toLocaleString([], {
                        month: 'short',
                        day: 'numeric',
                        hour: 'numeric',
                        minute: '2-digit',
                      })}
                    </time>
                  </button>
                  {tab !== 'Upcoming' &&
                    !n.snoozed &&
                    (n.until ?? 0) > now + 300000 &&
                    schedule.some((s) => s.id === n.id) && (
                      <button
                        className="later"
                        onClick={() => {
                          save(
                            rows.map((x) =>
                              x.id === n.id ? { ...x, read: true, snoozed: Date.now() + 300000 } : x,
                            ),
                          );
                          select('Upcoming');
                        }}
                      >
                        <AlarmClock size={15} /> Snooze 5 min
                      </button>
                    )}
                </article>
              ))}
            </section>
            {unread.length > 0 && tab !== 'Upcoming' && (
              <button className="read-all" onClick={() => save(rows.map((n) => ({ ...n, read: true })))}>
                Mark all read
              </button>
            )}
          </dialog>
        </>,
        document.body,
      )}
    </>
  );
}
