import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { Bell, Monitor, Moon, Timer, CalendarDays, Inbox, ShieldCheck } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { SettingsSwitch } from '../components/ui/SettingsSwitch';
import { Card } from '../components/ui/card';
import { Button } from '../components/ui/button';
import { permission, testWindowsAlert } from './delivery';
import { listen } from '@tauri-apps/api/event';
import { defaults, quietDefaults, quietNow } from './schedule';

export function WindowsStartup() {
  const { updatePreferences } = useApp();
  const [on, set] = useState<boolean>();
  const [error, report] = useState('');
  const [pending, busy] = useState(false);
  useEffect(() => {
    if (!isTauri()) return;
    void invoke<boolean>('reminder_startup', { change: null })
      .then(set)
      .catch(() => report('Could not read Windows startup settings.'));
  }, []);
  if (!isTauri()) return null;
  return (
    <div aria-busy={pending}>
      <SettingsSwitch
        label="Start StudyFlow with Windows"
        checked={!!on}
        description="Open StudyFlow when you sign in. Turn on Today’s plan in Notifications for a daily briefing."
        onChange={async (change) => {
          if (pending || on === undefined) return;
          busy(true);
          report('');
          try {
            const actual = await invoke<boolean>('reminder_startup', { change });
            set(actual);
            updatePreferences({ launchOnStartup: actual });
            if (actual !== change) report('Windows did not save this change.');
          } catch {
            report('Could not update startup. Check Windows permissions.');
          } finally {
            busy(false);
          }
        }}
      />
      {error && (
        <p className="pref-note" role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

function Lead({ label, value, change }: { label: string; value: number; change: (v: number) => void }) {
  return (
    <label className="sf-lead">
      <span>{label}</span>
      <select value={value} onChange={(e) => change(Number(e.target.value))}>
        {[0, 1, 2, 5, 10, 15, 20, 30, 45, 60, 90, 120].map((n) => (
          <option key={n} value={n}>
            {n ? n + ' min before' : 'Off'}
          </option>
        ))}
      </select>
    </label>
  );
}
const inboxOptions = [
  ['taskAlerts', 'Task deadlines', 'Group overdue tasks and tasks due today.'],
  ['priorityAlerts', 'High-priority tasks', 'Give an extra reminder the day before a deadline.'],
  ['missedAlerts', 'Missed study sessions', 'Review blocks that ended without recorded study time.'],
  ['cardAlerts', 'Flashcard review', 'See a daily count of due cards by deck.'],
  ['goalAlerts', 'Goal progress', 'Flag milestones that are due and goals falling behind.'],
  ['revisionAlerts', 'Practice test review', 'Suggest a topic from questions you missed.'],
  ['eveningAlerts', 'Evening review', 'Recap your day before sleep, or at 8 PM if no bedtime is planned.'],
  ['awardAlerts', 'Achievements', 'Open a newly earned badge or trophy.'],
] as const;
export function ReminderPreferences() {
  const { preferences: p, updatePreferences: update, cabinet } = useApp();
  const [access, setAccess] = useState(permission);
  const [nativeEnabled, setNativeEnabled] = useState<boolean | 'error'>();
  const [dismissed, setDismissed] = useState(false);
  const quiet = p.quietHours ?? quietDefaults;
  useEffect(() => {
    let disposed = false;
    const refresh = () => {
      setAccess(permission());
      if (isTauri())
        void invoke<boolean>('reminder_enabled')
          .then((enabled) => {
            if (!disposed) setNativeEnabled(enabled);
          })
          .catch(() => {
            if (!disposed) setNativeEnabled('error');
          });
    };
    refresh();
    window.addEventListener('focus', refresh);
    return () => {
      disposed = true;
      window.removeEventListener('focus', refresh);
    };
  }, []);
  const native = access === 'native';
  const framed =
    !native && typeof window !== 'undefined' && window.top !== window.self && access !== 'granted';
  const guidance = framed
    ? 'Open StudyFlow in its own tab to allow browser notifications.'
    : access === 'denied'
      ? 'Allow notifications in your browser’s site settings, then return here.'
      : access === 'unsupported'
        ? 'This browser supports in-app reminders only.'
        : '';
  async function changeDelivery(enabled: boolean) {
    if (enabled && permission() === 'default') {
      try {
        const result = await Notification.requestPermission();
        setAccess(result);
        setDismissed(result === 'default');
        if (result !== 'granted') return;
      } catch {
        setAccess('unsupported');
        return;
      }
    }
    update({ desktopNotifications: enabled });
  }
  return (
    <>
      <Card className="pref-block" data-pref="alerts">
        <h2>
          <Monitor />
          Delivery
        </h2>
        <div className="pref-switches">
          <SettingsSwitch
            label="In-app banners"
            description="Show a brief alert in StudyFlow. Reminders stay in your inbox."
            checked={p.inAppBanners !== false}
            onChange={(inAppBanners) => update({ inAppBanners })}
          />
          {guidance ? (
            <div className="pref-row" role="status">
              <div>
                <div>Desktop notifications</div>
                <div>{guidance}</div>
              </div>
              {framed && (
                <a href="#settings/notifications" target="_blank" rel="noopener noreferrer">
                  Open in new tab
                </a>
              )}
            </div>
          ) : (
            <SettingsSwitch
              label="Desktop notifications"
              checked={p.desktopNotifications && (native || access === 'granted')}
              description={
                native
                  ? nativeEnabled === false
                    ? 'Windows is blocking alerts. Allow StudyFlow Offline in Settings → System → Notifications.'
                    : nativeEnabled === 'error'
                      ? 'Could not read Windows permissions. Try the test at the bottom of this page.'
                      : 'Show Windows alerts while StudyFlow is open or minimized.'
                  : dismissed && access === 'default'
                    ? 'Turn on and choose Allow in the browser prompt.'
                    : 'Show browser alerts while this tab is open.'
              }
              onChange={changeDelivery}
            />
          )}
          <SettingsSwitch
            label="Today’s plan"
            description="See your next session, tasks and exams when you first open StudyFlow each day."
            checked={p.startupBriefing !== false}
            onChange={(startupBriefing) => update({ startupBriefing })}
          />
          <SettingsSwitch
            label="Quiet hours"
            description="Send reminders to the inbox only during this time."
            checked={quiet.enabled}
            onChange={(enabled) => update({ quietHours: { ...quiet, enabled } })}
          />
          {quiet.enabled && (
            <div className="pref-actions">
              {(['start', 'end'] as const).map((k) => (
                <label key={k} className="sf-time">
                  {k === 'start' ? 'From' : 'To'}
                  <input
                    type="time"
                    value={quiet[k]}
                    onChange={(e) =>
                      e.target.value && update({ quietHours: { ...quiet, [k]: e.target.value } })
                    }
                  />
                </label>
              ))}
              {quiet.start === quiet.end && <small>Choose different times to mute alerts.</small>}
            </div>
          )}
        </div>
      </Card>
      <Card className="pref-block" data-pref="sessions">
        <h2>
          <CalendarDays />
          Study reminders
        </h2>
        <div className="pref-switches">
          <Lead
            label="Upcoming session"
            value={p.sessionLeadMinutes ?? defaults.session}
            change={(sessionLeadMinutes) => update({ sessionLeadMinutes })}
          />
          <SettingsSwitch
            label="Session start reminders"
            description="Open the planner block or review a conflict with a running timer."
            checked={p.sessionStartAlerts !== false}
            onChange={(sessionStartAlerts) => update({ sessionStartAlerts })}
          />
          <SettingsSwitch
            label="Exam in one week"
            checked={p.examReminders}
            onChange={(examReminders) => update({ examReminders })}
          />
          <SettingsSwitch
            label="Exam tomorrow"
            checked={!!p.examTomorrow}
            onChange={(examTomorrow) => update({ examTomorrow })}
          />
          <SettingsSwitch
            label="Weekly analytics summary"
            description="Compare planned and recorded hours in your inbox on Sunday evening."
            checked={p.weeklyDigest}
            onChange={(weeklyDigest) => update({ weeklyDigest })}
          />
        </div>
      </Card>
      <Card className="pref-block" data-pref="breaks">
        <h2>
          <Timer />
          Focus and breaks
        </h2>
        <div className="pref-switches">
          <SettingsSwitch
            label="Four-hour break reminder"
            description="A pause or break resets the continuous study clock."
            checked={p.stretchAlerts !== false}
            onChange={(stretchAlerts) => update({ stretchAlerts })}
          />
          <SettingsSwitch
            label="Timer reminders"
            description="When your target is reached or a timed break ends."
            checked={p.focusAlerts !== false}
            onChange={(focusAlerts) => update({ focusAlerts })}
          />
        </div>
      </Card>
      <Card className="pref-block" data-pref="sleep">
        <h2>
          <Moon />
          Sleep
        </h2>
        <div className="pref-switches">
          <Lead
            label="Wind down"
            value={p.sleepLeadMinutes ?? defaults.sleep}
            change={(sleepLeadMinutes) => update({ sleepLeadMinutes })}
          />
          <SettingsSwitch
            label="Bedtime"
            description="At the start of each sleep block in Planner."
            checked={p.bedtimeAlerts !== false}
            onChange={(bedtimeAlerts) => update({ bedtimeAlerts })}
          />
        </div>
      </Card>
      <Card className="pref-block" data-pref="inbox">
        <h2>
          <Inbox />
          Inbox reminders
        </h2>
        <div className="pref-switches">
          {inboxOptions
            .filter(([key]) => key !== 'awardAlerts' || !!cabinet)
            .map(([key, label, description]) => (
              <SettingsSwitch
                key={key}
                label={label}
                description={description}
                checked={p[key] ?? key !== 'priorityAlerts'}
                onChange={(value) => update({ [key]: value })}
              />
            ))}
        </div>
      </Card>
      <Card className="pref-block" data-pref="system">
        <h2>
          <ShieldCheck />
          System alerts
        </h2>
        <div className="pref-switches">
          <SettingsSwitch
            label="Backup failures"
            description="Alert me if an automatic backup fails, at most once per day."
            checked={p.backupAlerts !== false}
            onChange={(backupAlerts) => update({ backupAlerts })}
          />
          {native && (
            <SettingsSwitch
              label="Windows app updates"
              description="Add new StudyFlow releases to the inbox."
              checked={p.updateAlerts !== false}
              onChange={(updateAlerts) => update({ updateAlerts })}
            />
          )}
        </div>
      </Card>
    </>
  );
}

const feedback = {
  off: 'Turn on Desktop notifications under Delivery to run this test.',
  blocked: 'Windows is blocking alerts. Allow StudyFlow Offline in Settings → System → Notifications.',
  failed: 'Could not send the test. Check Windows notification settings and reopen StudyFlow.',
  sent: 'Sent to Windows. If no banner appears, check Notification Center and Do not disturb.',
  quiet: 'Quiet hours are active. Try again after they end.',
  pending: 'Sending a test notification…',
};

export function WindowsNotificationTest({ enabled, sound }: { enabled: boolean; sound: boolean }) {
  const [status, setStatus] = useState<keyof typeof feedback | {code: string}>();
  const { preferences } = useApp();
  const pending = status === 'pending';
  const request = useRef<AbortController | null>(null);
  // A slow permission check must not submit a toast after opt-out or
  // a sound preference change. Windows owns alerts already submitted.
  useLayoutEffect(() => () => request.current?.abort(),
    [enabled, sound, preferences.quietHours, preferences.calendarZone]);
  useEffect(() => {
    const off = listen('study-reminder-test-failed', () => {
      setStatus(value => value === 'pending' || value === 'sent' ? 'failed' : value);
    });
    return () => { void off.then(unlisten => unlisten()).catch(() => {}); };
  }, []);
  async function test() {
    if (request.current || !enabled) return;
    const controller = new AbortController();
    request.current = controller;
    setStatus('pending');
    const result = await testWindowsAlert(enabled, sound, controller.signal, () => quietNow(preferences));
    request.current = null;
    setStatus(value => controller.signal.aborted ? undefined : value === 'failed' ? value : result);
  }
  return (
    <Card className="pref-block" data-pref="notification-test">
      <h2><Bell />Test Windows notifications</h2>
      <p className="pref-note" id="notification-test-info">
        {enabled
          ? 'Send one test outside quiet hours. It uses your sound preference and stays out of your inbox.'
          : feedback.off}
      </p>
      <Button type="button" variant="outline" className="self-start mt-3"
        disabled={!enabled || pending} onClick={test} aria-describedby="notification-test-info">
        <Bell />Send test notification
      </Button>
      <div className="pref-note" role="status" aria-live="polite">
        {enabled && status && <p className="mt-2">{typeof status === 'string' ? feedback[status] : feedback.failed + ' (' + status.code + ')'}</p>}
      </div>
    </Card>
  );
}
