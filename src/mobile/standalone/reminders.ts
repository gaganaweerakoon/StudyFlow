import { useEffect, useRef, useState } from 'react';
import { shift, type Data } from './model';

type Alert = { id: string; title: string; time: number; exact: false };
type AlarmBridge = {
  status: () => string;
  replace: (json: string) => number;
  enableNotifications: () => void;
};

export function phoneAlerts(
  { timer, breakMinutes, tasks }: Pick<Data, 'timer' | 'breakMinutes' | 'tasks'>,
  now: number,
): Alert[] {
  const alerts: Alert[] = [];
  if (timer && timer.mode !== 'paused' && !timer.rest?.paused) {
    const rest = timer.mode === 'break';
    const time = timer.since + (rest ? (timer.rest?.remaining ?? breakMinutes * 60) * 1000 : timer.target - timer.spent);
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

export function extraAlerts(exams:Data['exams'],prefs:Data['preferences'],now:number):Alert[] {
  const list:Alert[]=[];
  if(prefs?.exams) for(const exam of exams) {
    const time=new Date(shift(exam.date,-7)+'T'+(exam.time||'09:00')).getTime();
    if(time>now) list.push({id:'standalone-exam-'+exam.id.slice(0,180),title:'An exam is one week away',time,exact:false});
  }
  if(prefs?.weekly) {
    const date=new Date(now);
    date.setHours(19,0,0,0);
    date.setDate(date.getDate()+(7-date.getDay())%7);
    if(date.getTime()<=now)date.setDate(date.getDate()+7);
    for(let i=0;i<4;i++,date.setDate(date.getDate()+7)) list.push({id:'standalone-week-'+i,title:'Review your week in Analytics',time:date.getTime(),exact:false});
  }
  return list.sort((a,b)=>a.time-b.time).slice(0,16);
}
export function usePhoneReminders({ notifications, timer, breakMinutes, tasks, exams, preferences }: Data) {
  const prior = useRef<string | undefined>(undefined);
  const [attempt, retry] = useState(0);
  const allowed = useNotificationPermission();
  useEffect(() => {
    const bridge = window.StudyFlowAlarms;
    if (!bridge) return;
    const entries = notifications && allowed
      ? [...(preferences?.sessions===false?[]:phoneAlerts({ timer, breakMinutes, tasks }, Date.now())),...extraAlerts(exams,preferences,Date.now())]
      : [];
    const json = JSON.stringify(preferences?.sounds===false?entries.map(item=>({...item,silent:true})):entries);
    // Clear a pre-existing native schedule on launch if an opt-out was
    // committed just before Android stopped the previous process.
    if (prior.current === json) return;
    // Android replaces the previous schedule before reporting how many
    // alarms were accepted. A partial result invalidates both schedules.
    prior.current = undefined;
    try {
      if (bridge.replace(json) === entries.length) {
        prior.current = json;
        return;
      }
    } catch {
      // Platform bridge failure must not block offline data or focus actions.
    }
    // Android emits this on resume even when permission hasn't changed.
    // Recompute from committed data so expired or cancelled alarms stay off.
    const refresh = () => retry(n => n + 1);
    window.addEventListener('studyflow-reminders-refresh', refresh);
    return () => window.removeEventListener('studyflow-reminders-refresh', refresh);
  }, [notifications, allowed, timer, breakMinutes, tasks, exams, preferences, attempt]);
}
