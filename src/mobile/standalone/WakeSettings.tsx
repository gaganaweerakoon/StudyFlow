import { AlarmClock, BellRing, Moon, CalendarDays, Inbox } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Card } from '../../components/ui/card';
import { defaults } from './model';
import { nextWake } from './mobileAlerts';
import { usePhone } from './shared';
import { Heading } from './SettingsUI';
import { useNotificationPermission } from './reminders';
import { Picker } from './Picker';
import './inbox.css';

declare global {
  interface Window {
    StudyWake?: {
      save(json: string): number;
      missed(): number;
      audible(): boolean;
      take(): string;
      deliver(json: string): void;
    };
  }
}
export const wakeConfig = (p: typeof defaults) =>
  JSON.stringify({
    enabled: p.wake,
    time: p.wakeTime,
    days: p.wakeDays,
    skip: p.skipWake,
    vibrate: p.vibrate,
    snooze: p.snooze,
  });
export function WakeSettings() {
  const { data, save, now } = usePhone();
  const p = data.preferences ?? defaults;
  const change = (patch: Partial<typeof p>) => save({ preferences: { ...p, ...patch } });
  const allowed = useNotificationPermission();
  const [exact, set] = useState(false);
  useEffect(() => {
    const refresh = () => {
      try {
        set(JSON.parse(window.StudyFlowAlarms?.status() ?? '{}').exact === true);
      } catch {
        set(false);
      }
    };
    refresh();
    window.addEventListener('studyflow-reminders-refresh', refresh);
    return () => window.removeEventListener('studyflow-reminders-refresh', refresh);
  }, []);
  const next = nextWake(p, now);
  const toggle = (key: keyof typeof p, label: string) => (
    <label key={key} className="row">
      <input type="checkbox" checked={!!p[key]} onChange={(e) => change({ [key]: e.target.checked })} />
      {label}
    </label>
  );
  const time = (key: 'wakeTime' | 'quietStart' | 'quietEnd', label: string) => (
    <label>
      {label}
      <input
        type="time"
        value={p[key]}
        onChange={(e) => {
          if (e.target.value)
            change({ [key]: e.target.value, ...(key === 'wakeTime' ? { skipWake: 0 } : {}) });
        }}
      />
    </label>
  );
  const minutes = (key: 'lead' | 'sleepLead' | 'snooze', label: string) => (
    <label>
      {label}
      <Picker value={p[key]} onValueChange={(v) => change({ [key]: Number(v) })}>
        {(key === 'snooze' ? [5, 10, 15] : [0, 1, 2, 5, 10, 15, 20, 30, 45, 60, 90, 120]).map((n) => (
          <option key={n} value={n}>
            {n ? n + ' min' : 'Off'}
          </option>
        ))}
      </Picker>
    </label>
  );
  return (
    <>
      <Card>
        <Heading icon={AlarmClock}>Wake-up alarm</Heading>
        {toggle('wake', 'Wake me up')}
        {p.wake && (
          <>
            {time('wakeTime', 'Local time')}
            <div className="wake-days">
              {['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].map((name, i) => (
                <button
                  key={name}
                  type="button"
                  aria-pressed={!!(p.wakeDays & (1 << i))}
                  disabled={p.wakeDays === 1 << i}
                  onClick={() => change({ wakeDays: p.wakeDays ^ (1 << i), skipWake: 0 })}
                >
                  {name}
                </button>
              ))}
            </div>
            {minutes('snooze', 'Snooze')}
            {toggle('vibrate', 'Vibrate with alarm')}
            <small>Uses the Android alarm sound and volume. Check Do Not Disturb before relying on it.</small>
            {!window.StudyWake ? (
              <small>Preview only. Install StudyFlow for Android to ring alarms.</small>
            ) : (
              <>
                {!allowed && (
                  <button onClick={() => window.StudyFlowAlarms?.enableNotifications()}>
                    Allow notifications
                  </button>
                )}
                {!exact && (
                  <button onClick={() => window.StudyFlowAlarms?.enableExact()}>
                    Allow alarms &amp; reminders
                  </button>
                )}
                {!window.StudyWake.audible() && (
                  <button onClick={() => window.StudyFlowAlarms?.enableNotifications()}>
                    Enable alarm sound in Android
                  </button>
                )}
                {(!exact || !allowed || !window.StudyWake.audible()) && (
                  <small role="alert">Alarm needs permission or sound access.</small>
                )}
              </>
            )}
            <div className="wake-next">
              Next ·{' '}
              {new Date(next).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })}
              <button onClick={() => change({ skipWake: p.skipWake > now ? 0 : next })}>
                {p.skipWake > now ? 'Undo skip' : 'Skip next'}
              </button>
            </div>
          </>
        )}
      </Card>
      <Card>
        <Heading icon={BellRing}>Delivery</Heading>
        {toggle('live', 'Live timer on lock screen and in notifications')}
        {toggle('sounds', 'Reminder sounds')}
        {toggle('brief', 'Today’s plan')}
        {toggle('quiet', 'Quiet hours')}
        {p.quiet && (
          <>
            {time('quietStart', 'From')}
            {time('quietEnd', 'To')}
            <small>
              {p.quietStart === p.quietEnd
                ? 'Choose different times to mute alerts.'
                : 'Inbox only. Wake-up alarms still ring.'}
            </small>
          </>
        )}
      </Card>
      <Card>
        <Heading icon={CalendarDays}>Study reminders</Heading>
        {minutes('lead', 'Before a session')}
        {toggle('sessions', 'Session starts and conflicts')}
        {toggle('timerAlerts', 'Focus targets and break endings')}
        {toggle('stretch', 'Four hours without a break')}
        {toggle('exams', 'Exam in one week')}
        {toggle('examTomorrow', 'Exam tomorrow')}
        {toggle('weekly', 'Weekly analytics summary')}
      </Card>
      <Card>
        <Heading icon={Moon}>Sleep</Heading>
        {minutes('sleepLead', 'Wind down before sleep')}
        {toggle('bedtime', 'Bedtime')}
        <small>Schedule a block named Sleep in Planner.</small>
      </Card>
      <Card>
        <Heading icon={Inbox}>Inbox reminders</Heading>
        {toggle('deadlines', 'Task deadlines')}
        {toggle('priority', 'High-priority tasks due tomorrow')}
        {toggle('missed', 'Missed study sessions')}
        {toggle('cardsDue', 'Flashcards due')}
        {toggle('goalProgress', 'Goal progress')}
        {toggle('revision', 'Practice test review')}
        {toggle('evening', 'Evening review')}
        {toggle('awards', 'Achievements')}
        {toggle('updateAlerts', 'App updates')}
        {toggle('backupAlerts', 'Backup failures')}
      </Card>
    </>
  );
}
