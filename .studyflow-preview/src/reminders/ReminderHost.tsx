import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Bell, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useCalendarZone } from '../study/calendarZone';
import type { NotificationItem } from '../types/studyflow';
import { focusAlerts, minute, quietAt, schedule } from './schedule';
import { sendAlert } from './delivery';
import './reminders.css';

export function useOpenReminder() {
  const { markNotificationRead, readAgendaDateSessions, openCalendarEvent, setRoute } = useApp();
  return (n: NotificationItem) => {
    markNotificationRead(n.id);
    if (n.route === 'planner' && n.event) {
      const { id, date } = n.event;
      if (readAgendaDateSessions(date).some((s) => s.id === id)) {
        openCalendarEvent(id, date);
        return;
      }
    }
    setRoute(n.route);
  };
}

export function ReminderHost() {
  const app = useApp();
  const { zone, clock } = useCalendarZone();
  const open = useOpenReminder();
  const [banner, show] = useState<NotificationItem>();
  const last = useRef(app.focusTimer);
  const sent = useRef(new Set<string>());
  const live = useRef(false);
  const latest = useRef({ app, open });
  useLayoutEffect(() => {
    latest.current = { app, open };
  });
  useEffect(() => {
    live.current = true;
    const off = isTauri()
      ? listen<string>('study-reminder-open', ({ payload }) => {
          if (!live.current) return;
          const { app, open } = latest.current;
          if (payload === 'test') {
            app.setRoute('dashboard');
            return;
          }
          const item = app.notifications.find((n) => n.id === payload && n.id.startsWith('pc:'));
          if (item) open(item);
        })
      : undefined;
    return () => {
      live.current = false;
      void off?.then((unlisten) => unlisten()).catch(() => {});
    };
  }, []);
  useEffect(() => {
    if (!banner) return;
    const timer = window.setTimeout(() => show(undefined), 9000);
    return () => clearTimeout(timer);
  }, [banner]);

  const deliver = (n: NotificationItem, now: number) => {
    const stamp = clock(now).slice(11, 16);
    const key = n.id + ':' + (n.snoozedUntil ?? 0);
    if (sent.current.has(key)) return;
    sent.current.add(key);
    const item = {
      id: n.id,
      title: n.title,
      detail: n.detail,
      route: n.route,
      event: n.event,
      expiresAt: n.expiresAt,
      read: false,
      time: stamp,
      createdAt: now,
    };
    const { app } = latest.current;
    const p = app.preferences;
    app.deliverReminder(item);
    if (quietAt(stamp, p.quietHours) || n.id.startsWith('pc:weekly:')) return;
    if (n.route !== 'focus' || !app.pendingSessionPrompt || !n.id.startsWith('pc:start:')) show(item);
    if (p.desktopNotifications)
      void sendAlert(
        item,
        p.soundAlerts === false || (n.route === 'focus' && !n.id.startsWith('pc:rest:')),
        () => {
          if (live.current && latest.current.app.notifications.some((row) => row.id === n.id))
            latest.current.open(item);
        },
      ).catch(() => {
        /* The inbox and the in-app banner work without OS permission. */
      });
  };
  const dispatch = useRef(deliver);
  useLayoutEffect(() => {
    dispatch.current = deliver;
  });
  useEffect(() => {
    const tick = () => {
      const { app } = latest.current;
      const now = Date.now();
      const existing = new Set(app.notifications.map((n) => n.id));
      const due = schedule(app, now, zone);
      for (const n of due) if (n.due <= now && !existing.has(n.id)) dispatch.current(n, now);
      for (const n of app.notifications) {
        if (
          !n.id.startsWith('pc:') ||
          !n.snoozedUntil ||
          n.snoozedUntil > now ||
          !n.expiresAt ||
          n.expiresAt <= now
        )
          continue;
        if (n.event && !due.some((row) => row.id === n.id)) continue;
        if (
          n.route === 'focus' &&
          !focusAlerts(app.focusTimer, undefined, app.focusHistory, app.preferences, now).some(
            (f) => f.id === n.id,
          )
        )
          continue;
        dispatch.current(n, now);
      }
    };
    tick();
    const id = window.setInterval(tick, 15000);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('focus', tick);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('focus', tick);
    };
  }, [zone, app.preferences, app.sessions, app.exams, app.tasks]);
  useEffect(() => {
    const now = Date.now();
    for (const n of focusAlerts(app.focusTimer, last.current, app.focusHistory, app.preferences, now)) {
      if (!app.notifications.some((x) => x.id === n.id)) dispatch.current(n, now);
    }
    last.current = app.focusTimer;
  }, [app.focusTimer, app.preferences, app.focusHistory, app.notifications]);

  if (!banner) return null;
  return (
    <aside className="sf-alert" aria-live="polite">
      <button
        onClick={() => {
          open(banner);
          show(undefined);
        }}
      >
        <Bell size={18} />
        <span>
          <strong>{banner.title}</strong>
          <small>{banner.detail}</small>
        </span>
      </button>
      <button aria-label="Dismiss reminder" onClick={() => show(undefined)}>
        <X size={16} />
      </button>
    </aside>
  );
}
