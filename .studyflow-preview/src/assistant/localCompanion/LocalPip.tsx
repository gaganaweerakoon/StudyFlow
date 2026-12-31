import { readProfile } from '../portrait/profile';
import { TodaySummary } from '../today/TodaySummary';
import { Bell, Monitor, Moon } from 'lucide-react';
import { SettingsSwitch } from '../../components/ui/SettingsSwitch';
import { useEffect, useReducer, useRef, useState, type CSSProperties } from 'react';
import { useApp } from '../../context/AppContext';
import { localDay } from '../../domain/dateTime';
import { focusCredits } from '../../utils/focusCredits';
import { formatAnalyticsDuration } from '../../utils/analyticsDuration';
import {
  decide,
  eligible,
  linkedTask,
  loggedFocus,
  requestRecovery,
  snoozeTime,
  studyBlocks,
  type Block,
  type Preferences,
} from './rules';
import './local.css';

function useLocal() {
  const app = useApp();
  const prefs = app.preferences.localPip ?? {};
  const save = (patch: Preferences) => app.updatePreferences({ localPip: { ...prefs, ...patch } });
  return { app, prefs, save };
}

function useSchedule(watch: boolean) {
  const { readAgendaDateSessions } = useApp();
  const [, tick] = useReducer((n) => n + 1, 0);
  useEffect(() => {
    if (!watch) return;
    const timer = window.setInterval(tick, 15_000);
    document.addEventListener('visibilitychange', tick);
    window.addEventListener('focus', tick);
    window.addEventListener('pageshow', tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', tick);
      window.removeEventListener('focus', tick);
      window.removeEventListener('pageshow', tick);
    };
  }, [watch]);
  const now = Date.now();
  const today = new Date(now);
  const day = localDay(today);
  const midnight = today.setHours(0, 0, 0, 0);
  const blocks = watch
    ? studyBlocks([
        ...readAgendaDateSessions(localDay(new Date(midnight - 1))),
        ...readAgendaDateSessions(day),
      ]).filter((b) => b.end > midnight)
    : [];
  return { now, day, blocks };
}

const time = (ms: number) => new Date(ms).toTimeString().slice(0, 5);
type Schedule = ReturnType<typeof useSchedule>;

function BlockInfo({ block, schedule }: { block: Block; schedule: Schedule }) {
  const { tasks, focusHistory } = useApp();
  const { session, start, end } = block;
  const task = linkedTask(session, tasks);
  const focus = loggedFocus(focusHistory, schedule.now, schedule.day, focusCredits, session);
  return (
    <div className="sf-local-block">
      <strong>{session.title}</strong>
      <div>
        {session.date} · {time(start)}–{time(end)}
        {localDay(new Date(end)) !== session.date && ' (+1)'}
      </div>
      {task && (task.title !== session.title || task.status === 'done') && (
        <div>
          Task · {task.title}
          {task.status === 'done' && ' (done)'}
        </div>
      )}
      <div>{focus ? formatAnalyticsDuration(focus) + ' logged in Focus' : 'No linked Focus log'}</div>
    </div>
  );
}

function Summary({ schedule }: { schedule: Schedule }) {
  const { focusHistory } = useApp();
  const { blocks, day, now } = schedule;
  const logged = loggedFocus(focusHistory, now, day, focusCredits);
  const completed = blocks.filter((b) => b.session.status === 'completed').length;
  return (
    <p>
      {blocks.length ? completed + ' of ' + blocks.length + ' marked complete' : 'No study blocks today'}
      {' · '}
      {logged ? formatAnalyticsDuration(logged) + ' logged in Focus' : 'No Focus time logged today'}
    </p>
  );
}

export function LocalSettings() {
  const { app, prefs, save } = useLocal();
  return (
    <section aria-label="Local Pip check-ins" className="pt-5 space-y-3 border-t border-[var(--border-subtle)]">
      <div>
        <h3 className="flex items-center gap-2 font-display text-[14px] font-semibold">
          <Bell size={17} className="text-[var(--accent-text)]" /> Local Pip check-ins
        </h3>
        <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
          Only in this workspace while StudyFlow is open. No online requests or phone delivery.
        </p>
      </div>
      <div className="rounded-xl border border-[var(--border-subtle)] px-4 divide-y divide-[var(--border-subtle)]">
        {([
          ['before', '10 minutes before class'],
          ['after', 'After a study session'],
          ['recap', 'Daily recap at 20:30'],
          ['muted', 'Mute all local check-ins'],
        ] as const).map(([key, label]) => (
          <SettingsSwitch key={key} label={label} checked={prefs[key] === true}
            description={key === 'muted' ? 'Also pauses one-time reminders requested in Companion.' : undefined}
            onChange={checked => save({ [key]: checked, snooze: undefined })} />
        ))}
      </div>
      <p className="flex items-center gap-2 text-[12px] text-[var(--text-secondary)]">
        <Moon size={15} className="shrink-0" /> Quiet during Focus and from 21:30 to 05:00 local time.
      </p>
      {(app.preferences.desktopNotifications === false || prefs.muted) && (
        <p role="status" className="text-[13px] font-medium text-[var(--accent-text)]">
          {app.preferences.desktopNotifications === false ? 'Paused while desktop notifications are off.' : 'Check-ins and reminders are muted.'}
        </p>
      )}
    </section>
  );
}

// User-opened schedule stays available even if alerts are muted or notifications are disabled.
export function LocalAgenda({ settings, close }: { settings: () => void; close: () => void }) {
  const { app, prefs, save } = useLocal();
  const [open, setOpen] = useState(false);
  const schedule = useSchedule(open);
  const enabled =
    prefs.before ||
    prefs.after ||
    prefs.recap ||
    app.companionFollowUps.some((row) => row.status === 'scheduled');
  return (
    <details className="sf-local sf-local-agenda" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <TodaySummary icon={Monitor} label="Today on this PC"
        badge={prefs.muted ? 'Muted' : enabled && app.preferences.desktopNotifications !== false
          ? 'Check-ins on' : 'Check-ins off'} />
      {open && (
        <>
          <Summary schedule={schedule} />
          <div className="sf-local-actions">
            <button type="button" onClick={settings}>
              Check-in settings
            </button>
            {(enabled || prefs.muted) && (
              <button type="button" onClick={() => save({ muted: !prefs.muted, snooze: undefined })}>
                {prefs.muted ? 'Unmute' : 'Mute'}
              </button>
            )}
          </div>
          {schedule.blocks.map((block) => {
            const session = block.session;
            const planner = () => app.openCalendarEvent(session.id, session.date);
            return (
              <div className="sf-local-session" key={session.id}>
                <BlockInfo block={block} schedule={schedule} />
                <div className="sf-local-actions">
                  <button
                    type="button"
                    onClick={() => {
                      close();
                      planner();
                    }}
                  >
                    Open in Planner
                  </button>
                  {session.status === 'missed' && (
                    <button
                      type="button"
                      onClick={() => {
                        close();
                        requestRecovery(window, session, planner);
                      }}
                    >
                      Review missed class
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </>
      )}
    </details>
  );
}

export function LocalPrompt({ anchor, restore }: { anchor: CSSProperties; restore: () => void }) {
  const { app, prefs, save } = useLocal();
  const { focusTimer: timer } = app;
  const [visible, setVisible] = useState<string>();
  const card = useRef<HTMLElement>(null);
  const requests = app.companionFollowUps;
  const watch =
    prefs.before ||
    prefs.after ||
    prefs.recap ||
    visible ||
    prefs.snooze ||
    requests.some((item) => item.status === 'scheduled');
  const notifications = app.preferences.desktopNotifications !== false;
  const focus =
    timer.running ||
    !!timer.pausedFocus ||
    timer.completionModalOpen ||
    !!app.pendingSessionPrompt ||
    (timer.phase === 'focus' && timer.elapsedSeconds > 0);
  const schedule = useSchedule(Boolean(watch && !prefs.muted && notifications && !focus));
  const { day, now, blocks } = schedule;
  const due = eligible(
    now,
    day,
    blocks,
    prefs,
    {
      notifications,
      focus,
      hidden: document.hidden || app.route === 'settings',
    },
    requests,
    visible,
  );
  const { prompt, next } = decide(now, due, prefs, visible);
  useEffect(() => {
    if (next) {
      app.updatePreferences({ localPip: next });
      for (const item of due) {
        if (item.followUp?.status === 'scheduled' && next.seen?.includes(item.key))
          app.updateCompanionFollowUp(item.followUp.id, { status: item === prompt ? 'delivered' : 'skipped' });
      }
    }
    for (const item of requests) {
      if (item.status === 'scheduled' && now >= item.dueAt + 15 * 60_000)
        app.updateCompanionFollowUp(item.id, { status: 'skipped' });
    }
    if (visible !== prompt?.key) setVisible(prompt?.key);
  });

  if (!prompt || prompt.key !== visible) return null;
  const session = prompt.block?.session;
  const snooze = snoozeTime(now, prompt);
  const close = () => {
    if (card.current?.contains(document.activeElement)) restore();
    setVisible(undefined);
  };
  const planner = () => (session ? app.openCalendarEvent(session.id, session.date) : app.setRoute('planner'));
  const heading = prompt.followUp
    ? 'Your reminder'
    : prompt.kind === 'before'
      ? 'Coming up'
      : prompt.kind === 'after'
        ? 'How did it go?'
        : 'Your day so far';
  return (
    <section
      ref={card}
      className="sf-local sf-local-card"
      aria-label="Pip check-in"
      style={{ ...anchor, height: 'auto', maxHeight: anchor.height }}
      onKeyDown={(e) => {
        if (e.key === 'Escape') {
          e.stopPropagation();
          close();
        }
      }}
    >
      <div role="status" aria-atomic="true">
        <strong>{readProfile(app.preferences.pipProfile).name} · {heading}</strong>
        {prompt.followUp ? (
          <p>{prompt.followUp.topic}</p>
        ) : prompt.block ? (
          <BlockInfo block={prompt.block} schedule={schedule} />
        ) : (
          <Summary schedule={schedule} />
        )}
      </div>
      <div className="sf-local-actions">
        {session?.status === 'missed' ? (
          <button
            type="button"
            onClick={() => {
              close();
              requestRecovery(window, session, planner);
            }}
          >
            Review missed class
          </button>
        ) : (
          <button
            type="button"
            onClick={() => {
              close();
              planner();
            }}
          >
            Open Planner
          </button>
        )}
        <button
          type="button"
          disabled={!snooze}
          title={snooze ? undefined : 'Less than five minutes left'}
          onClick={() => {
            const until = snoozeTime(Date.now(), prompt);
            if (until) save({ snooze: { key: prompt.key, until } });
            close();
          }}
        >
          Snooze 5 min
        </button>
        <button type="button" onClick={close}>
          Dismiss
        </button>
        <button
          type="button"
          onClick={() => {
            save({ muted: true, snooze: undefined });
            close();
          }}
        >
          Mute
        </button>
      </div>
    </section>
  );
}
