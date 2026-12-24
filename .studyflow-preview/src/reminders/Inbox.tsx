import { useState, useEffect } from 'react';
import {
  AlarmClock,
  ListChecks,
  Layers,
  Target,
  ClipboardCheck,
  Trophy,
  Database,
  Download,
  Sunset,
  BedDouble,
  Bell,
  CalendarDays,
  CheckCheck,
  ChartNoAxesColumn,
  Coffee,
  GraduationCap,
  Settings2,
  Timer,
  X,
} from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useCalendarZone } from '../study/calendarZone';
import { useOpenReminder } from './ReminderHost';
import { minute, schedule } from './schedule';
import type { NotificationItem } from '../types/studyflow';

const tabs = ['All', 'Unread', 'Upcoming'] as const;
function icon(n: NotificationItem) {
  if (n.route === 'tasks') return ListChecks;
  if (n.route === 'flashcards') return Layers;
  if (n.route === 'goals') return Target;
  if (n.route === 'practice') return ClipboardCheck;
  if (n.route === 'achievements') return Trophy;
  if (n.id.startsWith('pc:backup:')) return Database;
  if (n.id.startsWith('pc:update:')) return Download;
  if (n.id.startsWith('pc:evening:')) return Sunset;
  if (n.id.startsWith('pc:bed:')) return BedDouble;
  if (n.id.startsWith('pc:rest:')) return Coffee;
  return n.route === 'focus'
    ? Timer
    : n.route === 'planner'
      ? CalendarDays
      : n.route === 'exams'
        ? GraduationCap
        : n.route === 'analytics'
          ? ChartNoAxesColumn
          : Bell;
}
export function Inbox({ close, legacy }: { close: () => void; legacy: (item: NotificationItem) => void }) {
  const app = useApp();
  const { zone, clock } = useCalendarZone();
  const open = useOpenReminder();
  const [now, time] = useState(Date.now);
  const [tab, select] = useState<(typeof tabs)[number]>('All');
  useEffect(() => {
    const id = setInterval(() => time(Date.now()), 15000);
    return () => clearInterval(id);
  }, []);
  const unread = app.notifications.filter((n) => !n.read);
  const upcoming = tab === 'Upcoming';
  const future = upcoming ? schedule(app, now, zone, 7).filter((n) => n.due < now + 7 * 86400000) : [];
  const rows = upcoming
    ? [
        ...future.filter((n) => n.due > now && !app.notifications.some((notice) => notice.id === n.id)),
        ...app.notifications
          .filter(
            (n) => n.snoozedUntil && n.snoozedUntil > now && (!n.event || future.some((f) => f.id === n.id)),
          )
          .map((n) => ({ ...n, due: n.snoozedUntil! })),
      ]
        .sort((a, b) => a.due - b.due)
        .map((n) => ({ ...n, createdAt: n.due }))
    : tab === 'Unread'
      ? unread
      : app.notifications;
  const dateLabel = (n: NotificationItem) => {
    if (!n.createdAt || !Number.isFinite(n.createdAt)) return n.time;
    const stamp = clock(n.createdAt);
    if (stamp.slice(0, 10) === clock(now).slice(0, 10)) return stamp.slice(11, 16);
    return new Date(n.createdAt).toLocaleString(undefined, {
      timeZone: zone,
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  };
  return (
    <section role="dialog" aria-label="Notifications" className="sf-inbox">
      <header>
        <h2>Notifications</h2>
        <button
          title="Notification settings"
          aria-label="Notification settings"
          onClick={() => {
            location.hash = 'settings/notifications';
            app.setRoute('settings');
            close();
          }}
        >
          <Settings2 size={17} />
        </button>
        <button aria-label="Close notifications" onClick={close}>
          <X size={17} />
        </button>
      </header>
      <nav aria-label="Filter notifications">
        {tabs.map((t) => (
          <button key={t} aria-pressed={t === tab} onClick={() => select(t)}>
            {t}
            {t === 'Unread' && unread.length > 0 ? ' (' + unread.length + ')' : ''}
          </button>
        ))}
      </nav>
      <div className="sf-inbox-list">
        {upcoming && <p>Scheduled reminders for the next seven days</p>}
        {!rows.length && (
          <div className="sf-inbox-empty">
            <CheckCheck size={24} />
            {upcoming ? 'No upcoming reminders.' : 'You’re all caught up.'}
          </div>
        )}
        {rows.map((n) => {
          const Icon = icon(n);
          const snooze =
            !upcoming &&
            n.id.startsWith('pc:') &&
            !!n.expiresAt &&
            n.expiresAt > now + 5 * minute &&
            !n.snoozedUntil &&
            /^pc:(before|rest|overtime):/.test(n.id) &&
            !!n.createdAt &&
            now - n.createdAt < 30 * minute;
          return (
            <article key={n.id} data-new={!upcoming && !n.read}>
              <button
                className="sf-inbox-row"
                onClick={() => {
                  if (n.id.startsWith('pc:')) open(n);
                  else legacy(n);
                  close();
                }}
              >
                <i>
                  <Icon size={17} />
                </i>
                <span>
                  <strong>{n.title}</strong>
                  <small>{n.detail}</small>
                </span>
                <time>{dateLabel(n)}</time>
              </button>
              {snooze && (
                <button
                  className="sf-snooze"
                  onClick={() => {
                    app.snoozeReminder(n.id, Date.now() + 5 * minute);
                    select('Upcoming');
                  }}
                >
                  <AlarmClock size={14} /> Snooze 5 min
                </button>
              )}
            </article>
          );
        })}
      </div>
      {!upcoming && unread.length > 0 && (
        <footer>
          <button onClick={app.markAllNotificationsRead}>
            <CheckCheck size={16} />
            Mark all read
          </button>
        </footer>
      )}
    </section>
  );
}
