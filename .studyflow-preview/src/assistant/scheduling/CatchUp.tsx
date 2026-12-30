import { PlanReview, VerifiedRows, inspectPlan, type PlanHandle } from './PlanReview';
import type { PipWriteReceipt } from '../../domain/workspaceTypes';
import { studyHours } from './protections';
import { Returns } from './Returns';
import { useEffect, useLayoutEffect, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useAssistant } from '../AssistantContext';
import { useCalendarZone } from '../../study/calendarZone';
import { readCalendar, shift, type Choice } from './workspace';
import { compare, type Calendar, type Window } from './schedule';
import { time } from '../recovery/plan';

const reasons: Record<string, string> = {
  duration: 'Confirm the full duration.',
  unavailable: 'Recording is unavailable.',
  'estimated-duration': 'Confirm the estimate before scheduling.',
  availability: 'Confirm recording access.',
  prerequisite: 'Schedule the required earlier work first.',
  cycle: 'Check circular prerequisites.',
  expired: 'The deadline has passed.',
  capacity: 'Another activity needs this time.',
  'daily-limit-or-order': 'Check the daily limits or prerequisite order.',
  'no-contiguous-window': 'No uninterrupted window fits before the deadline.',
  unresolved: 'Search limit reached. Try fewer tasks or a shorter range.',
  'lock-conflict': 'An existing lock conflicts with the calendar.',
};
const minutes = (v: string) => Number(v.slice(0, 2)) * 60 + Number(v.slice(3));
const initial = { subjects: 2, classDay: 1, otherDay: 2 };
const modes = ['earliest', 'repair'] as const;
const label = { earliest: 'Earliest finish', repair: 'Fewest moves' };
type Props = { onCalendar?: (current?: Calendar) => void };
export function CatchUp({ onCalendar }: Props) {
  const pip = useAssistant(),
    app = useApp();
  if (!pip.learningPolicy.study || pip.active.temporary || !pip.learningScope.startsWith('desktop.'))
    return null;
  return (
    <Planner
      onCalendar={onCalendar}
      key={JSON.stringify([
        pip.learningScope,
        pip.active.id,
        pip.learningPolicy,
        app.getTaskWorkspaceEpoch(),
      ])}
    />
  );
}
function Planner({ onCalendar }: Props) {
  const app = useApp();
  const { learningPolicy, learningScope } = useAssistant();
  const { zone, clock } = useCalendarZone();
  const [opened, setOpened] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!opened) return;
    const refresh = () => setNow(Date.now());
    let timer: number;
    const tick = () => {
      refresh();
      timer = window.setTimeout(tick, 60001 - (Date.now() % 60000));
    };
    tick();
    window.addEventListener('focus', refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('focus', refresh);
    };
  }, [opened]);
  const today = clock(now).slice(0, 10);
  const [days, setDays] = useState(7);
  const [windows, setWindows] = useState<Window[]>([]);
  const [date, setDate] = useState(today);
  const [start, setStart] = useState('09:00');
  const [end, setEnd] = useState('12:00');
  const [choices, setChoices] = useState<Choice[]>([]);
  const [caps, setCaps] = useState(initial);
  const [paused, setPaused] = useState(false);
  const [mode, setMode] = useState<(typeof modes)[number]>('earliest');
  const [submitted, setSubmitted] = useState<PlanHandle>();
  const [receipt, setReceipt] = useState<PipWriteReceipt>();
  const [error, setError] = useState('');
  const [last, setLast] = useState<{
    key: string;
    plans: ReturnType<typeof compare>;
    calendar: Calendar;
  }>();
  const [prior, setPrior] = useState<Calendar['previous']>();
  const [locked, setLocked] = useState<string[]>([]);
  // A successful B write publishes the verified snapshot in flushSync.
  // Its new revision invalidates the old plan and unmounts the dialog before
  // its callback can return. Only accept the exact reviewed payload.
  const published = submitted ? app.pipWriteReceipts[submitted.key] : undefined;
  useLayoutEffect(() => {
    if (!submitted || !published?.batch) return;
    const controller = new AbortController();
    void (async () => {
      try {
        const receipt = await inspectPlan(submitted, app, learningScope, zone, controller.signal);
        if (controller.signal.aborted || !receipt.batch) return;
        const ids = receipt.batch.items.map(
          (item) => app.savedSessions.find((row) => row.id === item.itemId)?.linkedTaskId,
        );
        setChoices((current) => current.filter((c) => !ids.includes(c.id)));
        setReceipt(receipt);
        setLast(undefined);
        setPrior(undefined);
        setLocked([]);
        setError('');
      } catch {
        if (!controller.signal.aborted)
          setError('Reopen Planner to verify the saved blocks before trying again.');
      } finally {
        if (!controller.signal.aborted) setSubmitted(undefined);
      }
    })();
    return () => controller.abort();
  }, [submitted, published, app.savedSessions, learningScope, zone]);
  const subjects = app.subjects.filter((s) => !s.archived);
  const tasks = app.tasks.filter((t) => t.status !== 'done' && subjects.some((s) => s.id === t.subjectId));
  const name = (id: string) => tasks.find((t) => t.id === id)?.title ?? id;
  const subject = (id: string) => subjects.find((s) => s.id === id)?.name;
  const horizon = shift(today, days - 1);
  function input(at: number) {
    const calendar = readCalendar(
      {
        subjects: app.subjects,
        tasks: app.tasks,
        goals: app.goals,
        exams: app.exams,
        savedSessions: app.savedSessions,
        focusTimer: app.focusTimer,
        readAgendaDateSessions: app.readAgendaDateSessions,
        readPlanCalendarOccupancy: app.readPlanCalendarOccupancy,
        getTaskWorkspaceEpoch: app.getTaskWorkspaceEpoch,
        focusHistory: learningPolicy.history ? app.focusHistory : undefined,
      },
      zone,
      at,
      days,
      windows,
      choices,
      paused,
      caps,
    );
    const rev = app.companionRevision();
    if (rev !== undefined) calendar.revision = String(rev);
    return learningPolicy.memory && app.preferences.pipMemoryEnabled !== false
      ? studyHours(
          calendar,
          learningScope,
          app.getTaskWorkspaceEpoch()!,
          () => app.preferences.pipScopedMemory,
        )
      : calendar;
  }
  const key = (x: Calendar) =>
    JSON.stringify({ ...x, now: Math.ceil(Date.parse(x.now) / 60000), prior, locked });
  let valid = false;
  if (opened && last)
    try {
      valid = key(input(now)) === last.key;
    } catch {
      valid = false;
    }
  const plan = valid ? last?.plans[mode] : undefined;
  const describeChange = (id: string) => {
    const change = plan?.changes.find((c) => c.id === id);
    if ((!prior && !last?.calendar.previous) || !change) return '';
    if (change.type === 'move' && change.from)
      return (
        ' · moved from ' +
        change.from.date +
        ' ' +
        time(change.from.start) +
        ' · ' +
        (last?.calendar.fixed.some(
          (f) => f.date === change.from!.date && f.start < change.from!.end && f.end > change.from!.start,
        )
          ? 'previous time occupied'
          : label[mode])
      );
    return change.type === 'insert' ? ' · new' : ' · unchanged';
  };
  function generate() {
    try {
      if (!windows.length || !choices.length) throw Error('Select a task and add an available window.');
      if (windows.some((w) => w.date < today || w.date > horizon))
        throw Error('Remove windows outside the chosen date range.');
      const at = Date.now(),
        base = input(at);
      const x = {
        ...base,
        previous: base.previous
          ? [...base.previous, ...(prior ?? []).filter((p) => !base.retain?.includes(p.id))]
          : prior,
        locked,
      };
      if (
        base.previous?.some(
          (p) =>
            locked.includes(p.id) &&
            prior?.some(
              (b) => b.id === p.id && (b.start !== p.start || b.date !== p.date || b.end !== p.end),
            ),
        )
      )
        throw Error('Clear the reference lock before moving a saved block.');
      const plans = compare(x);
      setNow(at);
      setError('');
      setLast({ key: key(base), plans, calendar: x });
    } catch (e) {
      setLast(undefined);
      setError(e instanceof Error ? e.message : 'Check the calendar.');
    }
  }
  const edit = (id: string, change: Partial<Choice>) =>
    setChoices(choices.map((c) => (c.id === id ? { ...c, ...change } : c)));
  return (
    <details onToggle={(e) => setOpened(e.currentTarget.open)}>
      <summary>Catch up across subjects</summary>
      {opened && (
        <>
          <small>
            Local preview · {zone} · Only confirmed blocks are saved. No study credit. Include breaks in your
            reserved time. Exam days are protected from the exam start through midnight.
          </small>
          {receipt && <VerifiedRows receipt={receipt} />}
          <h3>1 · Choose unfinished tasks</h3>
          {!tasks.length && <p>No open tasks. Add recordings to Tasks to plan them here.</p>}
          {tasks.map((t) => {
            const c = choices.find((q) => q.id === t.id);
            const linked = app.savedSessions.filter(
              (row) => row.linkedTaskId === t.id && row.status === 'upcoming',
            );
            const saved = linked.length === 1 ? linked[0] : undefined;
            return (
              <div key={t.id}>
                <label>
                  <input
                    type="checkbox"
                    checked={!!c}
                    onChange={() =>
                      setChoices(
                        c
                          ? choices.filter((q) => q.id !== t.id)
                          : [
                              ...choices,
                              {
                                id: t.id,
                                kind: t.recording ? 'recording' : 'task',
                                access: false,
                                minutes: t.recording
                                  ? Math.ceil(t.recording.totalSeconds / 60) +
                                    Math.ceil(t.recording.bufferMinutes)
                                  : undefined,
                              },
                            ],
                      )
                    }
                  />
                  {t.title} · {subject(t.subjectId)}
                  {t.dueDate ? ' · due ' + t.dueDate : ''}
                </label>
                {c && (
                  <div className="st-grid">
                    {saved && (
                      <label>
                        <input
                          type="checkbox"
                          checked={c.moveSession === saved.id}
                          onChange={(e) =>
                            edit(t.id, {
                              moveSession: e.target.checked ? saved.id : undefined,
                              minutes: Math.round(saved.durationHours * 60),
                            })
                          }
                        />
                        Reopen saved time · {saved.date} {time(Math.round(saved.startHour * 60))}. Keep its
                        original duration.
                      </label>
                    )}
                    <label>
                      Activity
                      <select
                        value={c.kind}
                        onChange={(e) =>
                          edit(t.id, {
                            kind: e.target.value as Choice['kind'],
                            access: false,
                            release: undefined,
                          })
                        }
                      >
                        <option value="task">Task</option>
                        <option value="recording">Recording</option>
                        <option value="review">Optional review</option>
                      </select>
                    </label>
                    <label>
                      Minutes with buffer
                      <input
                        type="number"
                        min={1}
                        max={1440}
                        placeholder={t.estimatedMinutes ? 'Estimate ' + t.estimatedMinutes : 'Confirm length'}
                        value={c.minutes ?? ''}
                        onChange={(e) => edit(t.id, { minutes: Number(e.target.value) || undefined })}
                      />
                    </label>
                    <label>
                      Earlier cutoff, if any
                      <input
                        type="datetime-local"
                        value={c.cutoff ?? ''}
                        onChange={(e) => edit(t.id, { cutoff: e.target.value })}
                      />
                    </label>
                    {c.kind === 'recording' && (
                      <label>
                        Available from, if delayed
                        <input
                          type="datetime-local"
                          value={c.release ?? ''}
                          onChange={(e) => edit(t.id, { release: e.target.value })}
                        />
                      </label>
                    )}
                    {c.kind === 'recording' && (
                      <label>
                        <input
                          type="checkbox"
                          checked={c.access}
                          onChange={(e) => edit(t.id, { access: e.target.checked })}
                        />
                        I confirmed access
                      </label>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          <label>
            <input type="checkbox" checked={paused} onChange={(e) => setPaused(e.target.checked)} />
            Skip optional practice
          </label>
          <h3>2 · Add available hours</h3>
          <div className="st-grid">
            <label>
              Range
              <select value={days} onChange={(e) => setDays(+e.target.value)}>
                {[1, 7, 14, 30, 90].map((n) => (
                  <option key={n} value={n}>
                    {n === 1 ? 'Today' : n + ' days'}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Day
              <input
                type="date"
                min={today}
                max={horizon}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
            <label>
              From
              <input type="time" value={start} onChange={(e) => setStart(e.target.value)} />
            </label>
            <label>
              Until
              <input type="time" value={end} onChange={(e) => setEnd(e.target.value)} />
            </label>
          </div>
          <button
            disabled={!start || !end || start >= end || date < today || date > horizon}
            onClick={() => {
              setWindows([...windows, { date, start: minutes(start), end: minutes(end) }]);
              setError('');
            }}
          >
            Add window
          </button>
          {windows.map((w, i) => (
            <div key={i} className="st-line">
              {w.date} · {time(w.start)}–{time(w.end)}
              <button
                aria-label={'Remove window ' + (i + 1)}
                onClick={() => setWindows(windows.filter((_, j) => j !== i))}
              >
                Remove
              </button>
            </div>
          ))}
          <div className="st-grid">
            {(['subjects', 'classDay', 'otherDay'] as const).map((k, i) => (
              <label key={k}>
                {['Subjects including classes', 'Recordings on class days', 'Recordings on other days'][i]}
                <input
                  type="number"
                  min={0}
                  value={caps[k]}
                  onChange={(e) => setCaps({ ...caps, [k]: +e.target.value })}
                />
              </label>
            ))}
          </div>
          {prior && (
            <fieldset>
              <legend>Keep selected times fixed</legend>
              {prior.map((b) => (
                <label key={b.id}>
                  <input
                    type="checkbox"
                    checked={locked.includes(b.id)}
                    onChange={(e) =>
                      setLocked(e.target.checked ? [...locked, b.id] : locked.filter((id) => id !== b.id))
                    }
                  />
                  {name(b.id)} · {b.date} {time(b.start)}–{time(b.end)}
                </label>
              ))}
              <button
                onClick={() => {
                  setPrior(undefined);
                  setLocked([]);
                  setLast(undefined);
                }}
              >
                Clear reference plan
              </button>
            </fieldset>
          )}
          <button type="button" className="st-primary" onClick={generate}>
            Compare schedules
          </button>
          <div role="status">
            {error ||
              (last && !valid
                ? 'Inputs or time changed. Compare again.'
                : plan &&
                  (plan.status === 'resolved'
                    ? plan.minutes + ' minutes planned · ' + plan.blocks.length + ' blocks'
                    : reasons[plan.status]))}
          </div>
          {plan && last && (
            <div className="st-stack">
              {plan.status === 'resolved' &&
                plan.missing.map((m) => (
                  <p key={m.id}>
                    <strong>
                      {name(m.id)}
                      {m.minutes && m.reason !== 'estimated-duration'
                        ? ' · ' + m.minutes + ' min unscheduled'
                        : ''}
                    </strong>{' '}
                    · {reasons[m.reason]}
                  </p>
                ))}
              <div className="st-line">
                {modes.map((k) => (
                  <button key={k} aria-pressed={mode === k} onClick={() => setMode(k)}>
                    {label[k]}
                  </button>
                ))}
              </div>
              {plan.status === 'resolved' && (
                <>
                  <small>
                    {mode === 'repair'
                      ? 'Keeps as many reference times as possible, then compares finish times.'
                      : 'Finishes required work first, then optional reviews.'}{' '}
                    Both choices prioritize required tasks and respect protected time.
                    {!!last.calendar.protectedHours?.length &&
                      ' Includes saved protected hours for selected subjects.'}
                  </small>
                  {Object.entries(plan.capacity).map(([day, free]) => (
                    <section key={day}>
                      <strong>
                        {new Intl.DateTimeFormat('en-GB', { weekday: 'long', timeZone: 'UTC' }).format(
                          new Date(day),
                        )}{' '}
                        · {day} · {free} min free
                      </strong>
                      {last.calendar.fixed
                        .filter((f) => f.kind === 'live' && f.date === day)
                        .map((f) => (
                          <small key={f.id}>
                            Fixed class · {time(f.start)}–{time(f.end)} · {subject(f.subject ?? '')}
                          </small>
                        ))}
                      {plan.blocks
                        .filter((b) => b.date === day)
                        .map((b) => (
                          <div key={b.id}>
                            <strong>
                              {time(b.start)}–{time(b.end)}
                            </strong>{' '}
                            · {name(b.id)} · {subject(b.subject)}
                            {describeChange(b.id)}
                            {plan.risks.some((r) => r.id === b.id && r.slack === 0) && (
                              <small> · Ends at deadline</small>
                            )}
                          </div>
                        ))}
                    </section>
                  ))}
                  {plan.changes
                    .filter((c) => c.type === 'remove')
                    .map((c) => (
                      <p key={c.id}>Removed from preview · {name(c.id)}</p>
                    ))}
                  <PlanReview
                    key={'review' + mode + last.key}
                    blocks={plan.blocks}
                    mode={mode}
                    existing={(last.calendar.previous ?? []).flatMap((b) => {
                      const session = choices.find((c) => c.id === b.id)?.moveSession;
                      return session && last.calendar.retain?.includes(b.id) ? [{ ...b, session }] : [];
                    })}
                    rebuild={() => {
                      const base = input(Date.now());
                      if (key(base) !== last.key) throw Error('Calendar changed.');
                      return { ...base, previous: last.calendar.previous, locked };
                    }}
                    inspect={(handle) => {
                      setReceipt(undefined);
                      setSubmitted(handle);
                    }}
                  />
                  <Returns
                    key={mode + last.key}
                    calendar={last.calendar}
                    mode={mode}
                    subject={subject}
                    onCalendar={onCalendar}
                  />
                  {!!plan.blocks.length && !last.calendar.retain?.length && (
                    <button
                      onClick={() => {
                        setPrior(plan.blocks);
                        setLocked(plan.blocks.map((b) => b.id));
                        setMode('repair');
                        setLast(undefined);
                      }}
                    >
                      Use these times for comparison
                    </button>
                  )}
                </>
              )}
            </div>
          )}
        </>
      )}
    </details>
  );
}
