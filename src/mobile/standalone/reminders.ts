import { useEffect, useRef, useState } from 'react';
import type { Data } from './model';

type Alert = { id: string; title: string; time: number; exact: false };
type AlarmBridge = {
  status: () => string;
  replace: (json: string) => number;
  enableNotifications: () => void;
};

declare global {
  interface Window {
    StudyFlowAlarms?: AlarmBridge;
  }
}

export function phoneAlerts(
  { timer, breakMinutes, tasks }: Pick<Data, 'timer' | 'breakMinutes' | 'tasks'>,
  now: number,
): Alert[] {
  const alerts: Alert[] = [];
  if (timer && timer.mode !== 'paused') {
    const rest = timer.mode === 'break';
    const time = timer.since + (rest ? breakMinutes * 60_000 : timer.target - timer.spent);
    if (Number.isSafeInteger(time) && time > now) {
      alerts.push({
        id: 'standalone-' + (rest ? 'break-' : 'focus-') + timer.id.slice(0, 190),
        title: rest ? 'Your break has ended' : 'Focus target reached',
        time,
        exact: false,
      });
    }
  }
  // Lock-screen text never contains a task/subject title or a note excerpt.
  // Bound the list for AlarmManager on devices with many recurring tasks.
  const plan = tasks
    .filter((t) => !t.done && t.time && t.id.length <= 192)
    .map((t): Alert => ({
      id: 'standalone-task-' + t.id,
      title: 'A study session is scheduled',
      time: new Date(t.date + 'T' + t.time).getTime(),
      exact: false,
    }))
    .filter((entry) => Number.isSafeInteger(entry.time) && entry.time > now)
    .sort((a, b) => a.time - b.time)
    .slice(0, 32);
  return [...alerts, ...plan];
}

export function notificationsAllowed(bridge?: AlarmBridge) {
  try {
    return Boolean(bridge && JSON.parse(bridge.status())?.notifications === true);
  } catch {
    return false;
  }
}

function listenForPermissionChange(refresh: () => void) {
  window.addEventListener('studyflow-reminders-refresh', refresh);
  window.addEventListener('focus', refresh);
  document.addEventListener('visibilitychange', refresh);
  return () => {
    window.removeEventListener('studyflow-reminders-refresh', refresh);
    window.removeEventListener('focus', refresh);
    document.removeEventListener('visibilitychange', refresh);
  };
}

export function useNotificationPermission() {
  const [allowed, setAllowed] = useState(() => notificationsAllowed(window.StudyFlowAlarms));
  useEffect(() => {
    const refresh = () => setAllowed(notificationsAllowed(window.StudyFlowAlarms));
    refresh();
    return listenForPermissionChange(refresh);
  }, []);
  return allowed;
}

export function usePhoneReminders({ notifications, timer, breakMinutes, tasks }: Data) {
  const prior = useRef<string | undefined>(undefined);
  const allowed = useNotificationPermission();
  useEffect(() => {
    const bridge = window.StudyFlowAlarms;
    if (!bridge) return;
    const entries = notifications && allowed
      ? phoneAlerts({ timer, breakMinutes, tasks }, Date.now())
      : [];
    const json = JSON.stringify(entries);
    // Clear a pre-existing native schedule on launch if an opt-out was
    // committed just before Android stopped the previous process.
    if (prior.current === json) return;
    try {
      if (bridge.replace(json) >= 0) prior.current = json;
    } catch {
      // Platform bridge failure must not block offline data or focus actions.
    }
  }, [notifications, allowed, timer, breakMinutes, tasks]);
}
