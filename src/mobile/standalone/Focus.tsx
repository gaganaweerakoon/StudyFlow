import { useState } from 'react';
import { Award, History as HistoryIcon, Pause, Play, Coffee } from 'lucide-react';
import { freshTask, clock, elapsed, change, finish, put, today, shift, pretty, duration } from './model';
import { usePhone, Link, Editor, SubjectSelect, SubjectName, List, Empty } from './shared';
export function Focus() {
  const { data, now, save, start } = usePhone();
  const [task, set] = useState(() => freshTask('Focus'));
  const [complete, mark] = useState(false);
  const t = data.timer;
  const rest = t?.mode === 'break';
  const ms = t ? elapsed(t, now) : 0;
  const left = t ? (rest ? data.breakMinutes * 60000 - (now - t.since) : t.target - ms) : 0;
  return (
    <>
      {t ? (
        <section className="center">
          <span className="eyebrow">
            {rest ? 'Break' : t.mode === 'paused' ? 'Paused' : left < 0 ? 'Overtime' : 'Focusing'}
          </span>
          <h2>{t.title}</h2>
          <SubjectName value={t.subject} />
          <div className="digits">{clock(left)}</div>
          <progress max={t.target} value={ms} />
          <small>
            {clock(ms)} focused · {t.target / 60000} min target
          </small>
          <button
            className="primary"
            onClick={() =>
              save({ timer: change(t, t.mode === 'focus' ? 'paused' : 'focus', Date.now()) })
            }
          >
            {t.mode === 'focus' ? (
              <>
                <Pause />
                Pause
              </>
            ) : (
              <>
                <Play />
                {rest ? 'End break' : 'Resume'}
              </>
            )}
          </button>
          {!rest && (
            <button onClick={() => save({ timer: change(t, 'break', Date.now()) })}>
              <Coffee size={19} />
              Take {data.breakMinutes} min break
            </button>
          )}
          {t.task && (
            <label className="row">
              <input type="checkbox" checked={complete} onChange={(e) => mark(e.target.checked)} />
              Complete linked task
            </label>
          )}
          <button
            disabled={ms < 1000}
            onClick={() => {
              save(finish(data, t.id, Date.now(), complete));
              mark(false);
            }}
          >
            Finish & save
          </button>
          <button
            className="plain danger"
            onClick={() => {
              if (confirm('Discard the current session without saving time?')) {
                save({ timer: null });
                mark(false);
              }
            }}
          >
            Discard session
          </button>
        </section>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            start(task, true);
          }}
        >
          <label>
            Session name
            <input
              required
              value={task.title}
              onChange={(e) => set({ ...task, title: e.target.value })}
            />
          </label>
          <SubjectSelect value={task.subject} onChange={(subject) => set({ ...task, subject })} />
          <div className="row">
            {[15, 25, 45, 60].map((n) => (
              <button
                key={n}
                type="button"
                className="grow"
                aria-pressed={n === task.minutes}
                onClick={() => set({ ...task, minutes: n })}
              >
                {n}m
              </button>
            ))}
          </div>
          <label>
            Minutes
            <input
              type="number"
              required
              min={1}
              max={600}
              value={task.minutes || ''}
              onChange={(e) => set({ ...task, minutes: +e.target.value })}
            />
          </label>
          <button className="primary">
            <Play size={18} />
            Start focus
          </button>
        </form>
      )}
      <Link
        to="History"
        icon={HistoryIcon}
        hint={
          data.logs.length
            ? data.logs[0].title + ' · ' + duration(data.logs[0].ms)
            : 'View and edit sessions'
        }
      />
      {!t && (
        <>
          <h2>Planned tasks</h2>
          <List
            items={data.tasks.filter((x) => !x.done).sort((a, b) => a.date.localeCompare(b.date))}
            render={(x) => (
              <button key={x.id} onClick={() => start(x)}>
                <Play size={18} />
                {x.title} · {x.minutes} min
              </button>
            )}
          />
        </>
      )}
    </>
  );
}
export function History() {
  const { data, go } = usePhone();
  return (
    <List
      items={data.logs}
      empty="Finish a focus session to see it here."
      render={(l) => (
        <button className="link" key={l.id} onClick={() => go('Record', l.id)}>
          <span className="grow">
            {l.title}
            <small>
              {l.date} · {duration(l.ms)}
            </small>
            <SubjectName value={l.subject} />
          </span>
          Edit
        </button>
      )}
    />
  );
}
export function RecordEditor() {
  const { entry, data, save } = usePhone();
  const [l, set] = useState(() => data.logs.find((x) => x.id === entry.id)!);
  return (
    <Editor
      submit={() => save({ logs: put(data.logs, l) })}
      remove={() => save({ logs: data.logs.filter((x) => x.id !== l.id) })}
    >
      <label>
        Session name
        <input required value={l.title} onChange={(e) => set({ ...l, title: e.target.value })} />
      </label>
      <label>
        Date
        <input
          type="date"
          required
          max={today()}
          value={l.date}
          onChange={(e) => set({ ...l, date: e.target.value })}
        />
      </label>
      <label>
        Focused seconds
        <input
          type="number"
          required
          min={1}
          value={Math.floor(l.ms / 1000) || ''}
          onChange={(e) => set({ ...l, ms: +e.target.value * 1000 })}
        />
      </label>
      <label>
        Focus rating (0–5)
        <input
          type="number"
          min={0}
          max={5}
          value={l.rating}
          onChange={(e) => set({ ...l, rating: +e.target.value })}
        />
      </label>
      <SubjectSelect value={l.subject} onChange={(subject) => set({ ...l, subject })} />
    </Editor>
  );
}
export function Analytics() {
  const { data } = usePhone();
  const [end, set] = useState(today),
    [days, span] = useState(7),
    [subject, choose] = useState('');
  const start = shift(end, 1 - days);
  const logs = data.logs.filter(
    (l) => l.date >= start && l.date <= end && (!subject || l.subject === subject),
  );
  const dateList = Array.from({ length: days }, (_, i) => shift(end, -i));
  const bars = dateList.map((day) => {
    const entries = logs.filter((l) => l.date === day);
    return { day, entries, ms: entries.reduce((n, l) => n + l.ms, 0) };
  });
  const max = Math.max(1, ...bars.map((b) => b.ms));
  return (
    <>
      <div className="row">
        {[7, 14, 30].map((n) => (
          <button key={n} aria-pressed={days === n} className="grow" onClick={() => span(n)}>
            {n} days
          </button>
        ))}
      </div>
      <label>
        Through
        <input
          type="date"
          value={end}
          onChange={(e) => {
            if (e.target.value) set(e.target.value);
          }}
        />
      </label>
      <select value={subject} aria-label="Filter subjects" onChange={(e) => choose(e.target.value)}>
        <option value="">All subjects</option>
        {data.subjects.map((s) => (
          <option key={s.id} value={s.id}>
            {s.title}
          </option>
        ))}
      </select>
      <section>
        <h2>{duration(logs.reduce((n, l) => n + l.ms, 0))} focused</h2>
        <small>
          {logs.length} {logs.length === 1 ? 'session' : 'sessions'} · {pretty(start)} – {pretty(end)}
        </small>
        {!logs.length ? (
          <Empty>No focus time in this period.</Empty>
        ) : (
          <>
            <p>Daily focus time · tap for sessions</p>
            {bars.map((b) => (
              <details key={b.day}>
                <summary>
                  {pretty(b.day)} · {duration(b.ms)}
                  <progress max={max} value={b.ms} />
                </summary>
                {b.entries.length ? (
                  b.entries.map((l) => (
                    <p key={l.id}>
                      <SubjectName value={l.subject} />
                      {l.title} · {clock(l.ms)}
                    </p>
                  ))
                ) : (
                  <small>No sessions</small>
                )}
              </details>
            ))}
          </>
        )}
      </section>
      <Link to="History" icon={HistoryIcon} />
      <Link to="Achievements" icon={Award} />
    </>
  );
}
export function Achievements() {
  const { data: d } = usePhone();
  const badges: [string, number, number][] = [
    ['First session', d.logs.length, 1],
    ['Five study days', new Set(d.logs.map((l) => l.date)).size, 5],
    ['One hour focused', Math.floor(d.logs.reduce((n, l) => n + l.ms, 0) / 60000), 60],
    ['Ten tasks done', d.tasks.filter((t) => t.done).length, 10],
    ['Twenty reviews', Object.values(d.reviews).reduce((n, x) => n + x, 0), 20],
    ['First practice test', d.attempts.length, 1],
  ];
  return (
    <>
      {badges.map(([title, n, goal]) => (
        <section key={title}>
          <h2 className="row">
            <Award />
            {title}
          </h2>
          <progress value={n} max={goal} />
          <small>{n >= goal ? 'Earned' : n + ' / ' + goal}</small>
        </section>
      ))}
    </>
  );
}
