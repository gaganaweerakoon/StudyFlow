import { PipWindow } from '../assistant/PipWindow';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { isTauri } from '@tauri-apps/api/core';
import { listen } from '@tauri-apps/api/event';
import { Bell, X } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { useCalendarZone } from '../study/calendarZone';
import type { NotificationItem } from '../types/studyflow';
import { focusAlerts, quietAt, schedule } from './schedule';
import { activity, backupFailure } from './activity';
import { sendAlert } from './delivery';
import './reminders.css';

export function useOpenReminder() {
  const { cabinet, markNotificationRead, readAgendaDateSessions, openCalendarEvent, setRoute } = useApp();
  return (n: NotificationItem) => {
    markNotificationRead(n.id);
    if (n.route === 'planner' && n.event) {
      const { id, date } = n.event;
      if (readAgendaDateSessions(date).some((s) => s.id === id)) {
        openCalendarEvent(id, date);
        return;
      }
    }
    if (n.route === 'settings') {
      if (n.id.startsWith('pc:backup:')) location.hash = 'settings/backup';
      if (n.id.startsWith('pc:update:')) location.hash = 'settings/updates';
    }
    if (n.route === 'achievements' && cabinet) {
      const award = cabinet.recent.find((a) => 'pc:award:' + a.reward === n.id);
      if (award && cabinet.earned.has(award.reward)) cabinet.select(award);
    }
    setRoute(n.route);
  };
}

// Both desktop surfaces require the live provider tree, including when
// the floating launcher is hidden. Keep their lifecycles independent.
export function ReminderHost(props: { version?: string }) {
  return <><PipWindow /><ReminderDelivery {...props} /></>;
}

function ReminderDelivery({ version }: { version?: string }) {
  const app = useApp();
  const { zone, clock } = useCalendarZone();
  const open = useOpenReminder();
  const [banner, show] = useState<NotificationItem>();
  // Keep the inbox entry when navigating, but let the new view own its controls.
  useEffect(() => { show(undefined); }, [app.route]);
  const last = useRef(app.focusTimer);
  const sent = useRef(new Set<string>());
  const live = useRef(false);
  const latest = useRef({ app, open });
  useLayoutEffect(() => {
    latest.current = { app, open };
  });
  useEffect(() => {
    live.current = true;
    const subscriptions = isTauri() ? [
      listen<string>('study-reminder-read', ({ payload }) => {
        const { app } = latest.current;
        if (live.current && payload.startsWith('pc:') && app.notifications.some(n => n.id === payload))
          app.markNotificationRead(payload);
      }),
      listen<string>('study-reminder-open', ({ payload }) => {
          if (!live.current) return;
          const { app, open } = latest.current;
          if (payload === 'pc:test') {
            location.hash = 'settings/notifications';
            app.setRoute('settings');
            return;
          }
          const item = app.notifications.find((n) => n.id === payload && n.id.startsWith('pc:'));
          if (item) open(item);
        }),
    ] : [];
    return () => {
      live.current = false;
      subscriptions.forEach(off => void off.then((unlisten) => unlisten()).catch(() => {}));
    };
  }, []);
  useEffect(() => {
    if (!banner) return;
    const timer = window.setTimeout(() => show(undefined), 9000);
    return () => clearTimeout(timer);
  }, [banner]);

  const deliver = (n: NotificationItem & { inboxOnly?: boolean }, now: number) => {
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
    if (n.inboxOnly || quietAt(stamp, p.quietHours) || n.id.startsWith('pc:weekly:')) return;
    if (
      p.inAppBanners !== false &&
      (n.route !== 'focus' || !app.pendingSessionPrompt || !n.id.startsWith('pc:start:'))
    )
      show(item);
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
    const onFailure = () => {
      const { app } = latest.current;
      if (app.preferences.backupAlerts === false) return;
      const now = Date.now();
      const notice = backupFailure(clock(now).slice(0, 10));
      if (!app.notifications.some((n) => n.id === notice.id)) dispatch.current(notice, now);
    };
    window.addEventListener('studyflow-recovery-error', onFailure);
    return () => window.removeEventListener('studyflow-recovery-error', onFailure);
  }, [clock]);
  useEffect(() => {
    const tick = () => {
      const { app } = latest.current;
      const now = Date.now();
      const existing = new Set(app.notifications.map((n) => n.id));
      for (const n of activity(app, now, zone, version)) if (!existing.has(n.id)) dispatch.current(n, now);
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
  }, [
    zone,
    version,
    app.preferences,
    app.sessions,
    app.exams,
    app.tasks,
    app.decks,
    app.flashcards,
    app.goals,
    app.quizzes,
    app.cabinet?.pending.map((a) => a.reward).join(),
  ]);
  useEffect(() => {
    const now = Date.now();
    for (const n of focusAlerts(app.focusTimer, last.current, app.focusHistory, app.preferences, now)) {
      if (!app.notifications.some((x) => x.id === n.id)) dispatch.current(n, now);
    }
    last.current = app.focusTimer;
  }, [app.focusTimer, app.preferences, app.focusHistory, app.notifications]);

  if (!banner || app.preferences.inAppBanners === false) return null;
  return (
    <aside className="sf-alert" data-route={app.route} aria-live="polite">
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
