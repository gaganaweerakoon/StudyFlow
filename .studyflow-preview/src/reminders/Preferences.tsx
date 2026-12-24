import { useEffect, useState } from 'react';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { Monitor, Moon, Timer, CalendarDays } from 'lucide-react';
import { useApp } from '../context/AppContext';
import { SettingsSwitch } from '../components/ui/SettingsSwitch';
import { Button } from '../components/ui/button';
import { Card } from '../components/ui/card';
import { permission, sendAlert } from './delivery';
import { defaults, quietDefaults } from './schedule';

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
export function ReminderPreferences() {
  const { preferences: p, updatePreferences: update, setRoute } = useApp();
  const [access, setAccess] = useState(permission);
  const [status, report] = useState('');
  const quiet = p.quietHours ?? quietDefaults;
  useEffect(() => {
    const refresh = () => setAccess(permission());
    window.addEventListener('focus', refresh);
    return () => window.removeEventListener('focus', refresh);
  }, []);
  const allow = async () => {
    try {
      const state = permission() === 'default' ? await Notification.requestPermission() : permission();
      setAccess(state);
      if (state === 'native' || state === 'granted') return true;
    } catch {
      setAccess(permission());
    }
    report('System alerts are unavailable. You can still read reminders in StudyFlow.');
    return false;
  };
  const test = async () => {
    if (!(await allow())) return;
    try {
      await sendAlert(
        {
          id: 'test',
          title: 'StudyFlow reminders',
          detail: 'Your test alert is ready. Click to open Dashboard.',
          read: false,
          time: '',
          route: 'dashboard',
        },
        p.soundAlerts === false,
        () => setRoute('dashboard'),
      );
      report('Test sent. Click the notification to open Dashboard.');
    } catch {
      report('Could not show the test. Check notification permissions and Do Not Disturb.');
    }
  };
  return (
    <>
      <Card className="pref-block" data-pref="alerts">
        <h2>
          <Monitor />
          Delivery
        </h2>
        <SettingsSwitch
          label="Desktop notifications"
          checked={p.desktopNotifications && (access === 'native' || access === 'granted')}
          description="Show system alerts in addition to the in-app inbox."
          onChange={async (enabled) => {
            report('');
            update({ desktopNotifications: enabled && (await allow()) });
          }}
        />
        <div className="pref-actions">
          <Button variant="outline" onClick={test}>
            Send test notification
          </Button>
          <span className="pref-note">
            {access === 'native'
              ? 'Windows notifications'
              : access === 'granted'
                ? 'Permission granted'
                : access === 'denied'
                  ? 'Blocked in browser settings'
                  : access === 'unsupported'
                    ? 'Use a supported browser'
                    : 'Permission needed'}
          </span>
        </div>
        <p className="pref-note" role="status">
          {status ||
            (isTauri()
              ? 'Keep StudyFlow open or minimized. Set up Windows startup in General.'
              : 'Keep this tab open. Windows startup is available in the installed PC app.')}
        </p>
        <div className="pref-switches">
          <SettingsSwitch
            label="Today’s plan"
            description="See your next session, due tasks and exams on the first launch of the day."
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
    </>
  );
}
